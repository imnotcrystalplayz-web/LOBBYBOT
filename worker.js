
export class LobbyDatabase {
  constructor(ctx, env) {
    this.ctx = ctx;
    this.env = env;
  }

  async fetch(request) {
    return new Response("LobbyDatabase is running.");
  }
}

export default {
  async fetch(request, env, ctx) {
    return new Response(
      JSON.stringify({
        bot: "LobbyBot",
        status: "online",
        version: "LB-1.0"
      }),
      {
        headers: {
          "Content-Type": "application/json"
        }
      }
    );
  }
};
