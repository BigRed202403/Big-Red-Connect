/* ============================================================
   ✅ UPDATED: Rider Profile Worker (digits-only phone index fix)
   - Normalizes phone to digits-only on LOGIN + PUT
   - Phone index always uses digits-only
   - Existing records remain readable; future writes are normalized
   KV Bindings:
     RIDER_PROFILE
   ============================================================ */

   const legacy = {
    async fetch(request, env) {
      const url = new URL(request.url);
      const path = url.pathname;
      const method = request.method.toUpperCase();
  
      // ======================================================
      // CORS Preflight (Safari/Chrome safe)
      // ======================================================
      if (method === "OPTIONS") {
        return new Response(null, {
          status: 204,
          headers: corsHeaders(),
        });
      }
  
      // ======================================================
      // Health Check
      // ======================================================
      if (path === "/" && method === "GET") {
        return json({ ok: true, service: "bigred-profile" });
      }
  
      // ======================================================
      // POST /api/rider/login
      // (Lookup or create riderId via phone number)
      // ✅ phone index is digits-only
      // ======================================================
      if (path === "/api/rider/login" && method === "POST") {
        let body;
        try {
          body = await request.json();
        } catch {
          return json({ error: "Invalid JSON" }, 400);
        }
  
        const phoneRaw = String(body.phone || "").trim();
        const phone = digitsOnly(phoneRaw);
        if (!phone) return json({ error: "Missing phone" }, 400);
  
        // ✅ digits-only phone index lookup
        const existingId = await env.RIDER_PROFILE.get(`profile_phone:${phone}`);
        if (existingId) {
          return json({ riderId: existingId, created: false });
        }
  
        // Create new rider profile
        const riderId = "rider-" + crypto.randomUUID();
        const profile = {
          riderId,
          name: "",
          phone,               // ✅ stored digits-only
          homeAddress: "",
          gateCode: "",
          notes: "",
  
          // ✅ NEW (v1): rider notification preference
          // both | sms | push
          notifyPref: "both",
  
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        };
  
        await env.RIDER_PROFILE.put(`profile:${riderId}`, JSON.stringify(profile));
        await env.RIDER_PROFILE.put(`profile_phone:${phone}`, riderId); // ✅ digits-only index
  
        return json({ riderId, created: true });
      }
  
      // ======================================================
      // GET /api/rider/profile?riderId=...
      // ======================================================
      if (path === "/api/rider/profile" && method === "GET") {
        const riderId = url.searchParams.get("riderId");
        if (!riderId) return json({ error: "Missing riderId" }, 400);
  
        const raw = await env.RIDER_PROFILE.get(`profile:${riderId}`);
        if (!raw) return json({ error: "Not found" }, 404);
  
        // ✅ Back-compat: ensure notifyPref exists even for older profiles
        const prof = JSON.parse(raw);
        if (!isValidNotifyPref(prof.notifyPref)) prof.notifyPref = "both";
  
        // ✅ Back-compat: if older profile stored formatted phone, normalize on read response
        // (does not rewrite KV here; PUT will normalize)
        if (prof.phone) prof.phone = digitsOnly(prof.phone);
  
        return json(prof);
      }
  
      // ======================================================
      // PUT /api/rider/profile
      // Save profile changes + phone index updates
      // ✅ phone index always digits-only
      // ======================================================
      if (path === "/api/rider/profile" && method === "PUT") {
        let body;
        try {
          body = await request.json();
        } catch {
          return json({ error: "Invalid JSON" }, 400);
        }
  
        const riderId = body.riderId;
        if (!riderId) return json({ error: "Missing riderId" }, 400);
  
        const key = `profile:${riderId}`;
        const raw = await env.RIDER_PROFILE.get(key);
        if (!raw) return json({ error: "Not found" }, 404);
  
        const prof = JSON.parse(raw);
  
        // ✅ Normalize old stored phone before comparing
        const oldPhone = digitsOnly(prof.phone || "");
  
        // Merge fields safely
        prof.name        = body.name        ?? prof.name;
        prof.homeAddress = body.homeAddress ?? prof.homeAddress;
        prof.gateCode    = body.gateCode    ?? prof.gateCode;
        prof.notes       = body.notes       ?? prof.notes;
  
        // ✅ Normalize incoming phone (if provided)
        if (body.phone !== undefined) {
          const incomingPhone = digitsOnly(String(body.phone || "").trim());
          prof.phone = incomingPhone; // may be "" if cleared intentionally
        } else {
          // Keep existing, but ensure stored value is digits-only going forward
          prof.phone = digitsOnly(prof.phone || "");
        }
  
        // ✅ NEW (v1): notification preference (validated)
        if (body.notifyPref !== undefined) {
          const candidate = String(body.notifyPref || "").toLowerCase().trim();
          if (isValidNotifyPref(candidate)) {
            prof.notifyPref = candidate;
          } else {
            if (!isValidNotifyPref(prof.notifyPref)) prof.notifyPref = "both";
          }
        } else {
          if (!isValidNotifyPref(prof.notifyPref)) prof.notifyPref = "both";
        }
  
        prof.updatedAt = new Date().toISOString();
  
        // Save the updated profile
        await env.RIDER_PROFILE.put(key, JSON.stringify(prof));
  
        // ✅ Handle phone number changes (digits-only index keys)
        const newPhone = digitsOnly(prof.phone || "");
        if (newPhone !== oldPhone) {
          if (oldPhone) {
            await env.RIDER_PROFILE.delete(`profile_phone:${oldPhone}`);
          }
          if (newPhone) {
            await env.RIDER_PROFILE.put(`profile_phone:${newPhone}`, riderId);
          }
        } else {
          // ✅ Ensure index exists (self-heal)
          if (newPhone) {
            await env.RIDER_PROFILE.put(`profile_phone:${newPhone}`, riderId);
          }
        }
  
        return json({ ok: true, profile: prof });
      }
  
      // ======================================================
      // 404 Fallback
      // ======================================================
      return json({ error: "Not found" }, 404);
    },
  };
  
  /* ======================================================================
     RESPONSE HELPERS
  ====================================================================== */
  
  function digitsOnly(v) {
    return String(v || "").replace(/\D/g, "");
  }
  
  function isValidNotifyPref(v) {
    return v === "both" || v === "sms" || v === "push";
  }
  
  function corsHeaders() {
    return {
      "Access-Control-Allow-Origin": "https://bigredconnectokc.com",
      "Vary": "Origin",
      "Access-Control-Allow-Methods": "GET,POST,PUT,OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type",
    };
  }
  
  function json(obj, status = 200) {
    return new Response(JSON.stringify(obj), {
      status,
      headers: {
        ...corsHeaders(),
        "Content-Type": "application/json",
      },
    });
  }

import {createLegacyProfileFence} from './legacy-profile-fence.mjs';
export default {fetch:createLegacyProfileFence(legacy.fetch.bind(legacy))};
