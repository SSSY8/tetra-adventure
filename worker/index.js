// The part of the game that is more than a file. The full one comes with the next version.
export default {
  async fetch(request, env) {
    return new Response('not here', { status: 404, headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' } });
  },
};
