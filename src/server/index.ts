import { serve } from '@hono/node-server';
import { context, createServer, getServerPort, reddit, redis } from '@devvit/web/server';
import { createRelayZeroApp, type PlatformAdapter, type StoreAdapter } from './app.ts';

const devvitStore: StoreAdapter = {
  get: (key) => redis.get(key),
  set: (key, value) => redis.set(key, value),
  hGetAll: (key) => redis.hGetAll(key),
  hSet: (key, values) => redis.hSet(key, values),
  hIncrBy: (key, field, value) => redis.hIncrBy(key, field, value),
  zAdd: (key, member) => redis.zAdd(key, member),
  zRange: (key, start, stop) => redis.zRange(key, start, stop, { by: 'rank' }),
  zRank: (key, member) => redis.zRank(key, member),
  zCard: (key) => redis.zCard(key),
};

const devvitPlatform: PlatformAdapter = {
  isLocalDemo: false,
  getContext: () => ({
    postId: context.postId ?? '',
    subredditName: context.subredditName ?? '',
  }),
  getCurrentUsername: async () => {
    try {
      const name = await reddit.getCurrentUsername();
      return name || 'anonymous';
    } catch {
      return 'anonymous';
    }
  },
  submitComment: async (postId, text) => {
    if (!postId || !postId.startsWith('t3_')) {
      throw new Error('Missing valid Reddit post context');
    }
    const comment = await reddit.submitComment({
      id: postId as `t3_${string}`,
      text,
      runAs: 'USER',
    });
    return {
      id: comment.id,
      permalink: comment.permalink,
    };
  },
  submitDailyCustomPost: async (subredditName, title) => {
    const sub = subredditName || context.subredditName;
    if (!sub) {
      throw new Error('Missing subredditName in Devvit context');
    }
    const post = await reddit.submitCustomPost({
      subredditName: sub,
      title,
      entry: 'default',
    });
    return {
      id: post.id,
      url: post.url,
    };
  },
};

const app = createRelayZeroApp(devvitStore, devvitPlatform);

serve({
  fetch: app.fetch,
  createServer,
  port: getServerPort(),
});
