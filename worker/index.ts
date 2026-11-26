import { handleRequest } from './app';
import { ShineStore, createDoStoreClient } from './store';
import type { Env } from './types';

export { ShineStore };

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const store = createDoStoreClient(env.STORE);
    return handleRequest(request, env, store);
  },
};
