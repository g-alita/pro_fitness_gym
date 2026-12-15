
export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    // Send API requests to AWS Lambda
    if (url.pathname.startsWith("/api/")) {
      if (!env.BACKEND_API_URL) {
        return Response.json(
          { success: false, message: "Backend URL not configured" },
          { status: 503 }
        );
      }

      try {
        const backend = new URL(env.BACKEND_API_URL);

        const target = new URL(
          backend.pathname.replace(/\/+$/, "") +
          url.pathname +
          url.search,
          backend.origin
        );

        return await fetch(
          new Request(target, request),
          { redirect: "manual" }
        );
      } catch (error) {
        return Response.json(
          { success: false, message: "Backend request failed" },
          { status: 502 }
        );
      }
    }

    // Serve your website files
    return env.ASSETS.fetch(request);
  }
};
