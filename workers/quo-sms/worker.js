export default {
  async scheduled(_event,env,ctx){
    if(env.BRC_SONA_MORNING_ENABLED!=='true'||env.BRC_SONA_RPC_ENABLED!=='true'||!env.SONA_AVAILABILITY||!/^PN[A-Za-z0-9_-]+$/.test(env.QUO_INBOX_ID??''))return;
    ctx.waitUntil(env.SONA_AVAILABILITY.getByName(env.QUO_INBOX_ID).morningTransition());
  },
  async fetch(request, env) {

    // Only allow POST from your admin page
    if (request.method !== "POST") {
      return new Response("Method Not Allowed", { status: 405 });
    }

    try {
      // Parse incoming JSON
      const data = await request.json();
      const name  = (data.name || "").trim();
      const phone = (data.phone || "").trim();
      const note  = (data.note || "").trim();
      const adminSecret = request.headers.get("X-Admin-Secret");

      // Verify admin secret
      if (!adminSecret || adminSecret !== env.BIGRED_ADMIN_SECRET) {
        return new Response(JSON.stringify({ error: "Unauthorized" }), {
          status: 401,
          headers: { "Content-Type": "application/json" }
        });
      }

      // Validate phone
      if (!phone) {
        return new Response(JSON.stringify({ error: "Phone required" }), {
          status: 400,
          headers: { "Content-Type": "application/json" }
        });
      }

      // Build final message
      let finalMessage = "";
      if (name) finalMessage += `${name}: `;
      finalMessage += note;

      // Prepare request body for Quo
      const quoPayload = {
        from: env.QUO_FROM_NUMBER,
        to: phone,
        body: finalMessage
      };

      // Call Quo API
      const quoResponse = await fetch("https://api.quo.com/messages", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-API-Key": env.QUO_API_KEY
        },
        body: JSON.stringify(quoPayload)
      });

      const quoText = await quoResponse.text();

      // Return Quo's response back to admin UI
      return new Response(quoText, {
        status: quoResponse.status,
        headers: { "Content-Type": "application/json" }
      });

    } catch (err) {
      return new Response(JSON.stringify({ error: err.message }), {
        status: 500,
        headers: { "Content-Type": "application/json" }
      });
    }
  }
};
export {PrivateSonaAvailability,SonaAvailabilityState,PublicSonaStatus} from './availability-runtime.mjs';
