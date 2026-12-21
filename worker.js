
const DISCORD_API = "https://discord.com/api/v10";
const VERSION = "LB-1.1";
const HOUR = 60 * 60 * 1000;
const RESEND_COOLDOWN = 60 * 1000;
const DRAFT_LIFETIME = 15 * 60 * 1000;
const COMPONENTS_V2 = 32768;
const BLUE = 0x2389E8;

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" }
  });
}

function ephemeral(content, components = []) {
  return {
    type: 4,
    data: { content, flags: 64, components }
  };
}

function actionRow(...components) {
  return { type: 1, components };
}

function button(customId, label, emoji, style = 2) {
  return {
    type: 2,
    style,
    custom_id: customId,
    label,
    emoji: { name: emoji }
  };
}

function textInput(id, label, style = 1, required = false, value = "", maxLength = 4000) {
  const field = {
    type: 4,
    custom_id: id,
    label,
    style,
    required,
    max_length: maxLength
  };

  if (value) field.value = value;
  return field;
}

function modal(customId, title, fields) {
  return {
    type: 9,
    data: {
      custom_id: customId,
      title,
      components: fields.map(field => ({
        type: 1,
        components: [field]
      }))
    }
  };
}

async function discord(env, path, options = {}) {
  const response = await fetch(DISCORD_API + path, {
    ...options,
    headers: {
      Authorization: "Bot " + env.DISCORD_TOKEN,
      "Content-Type": "application/json",
      ...(options.headers || {})
    }
  });

  if (response.status === 204) return null;

  const result = await response.json().catch(() => ({}));

  if (!response.ok) {
    throw new Error(
      "Discord API " + response.status + ": " +
      JSON.stringify(result)
    );
  }

  return result;
}

function getUser(interaction) {
  return interaction.member?.user || interaction.user;
}

function getFields(data) {
  const result = {};

  for (const row of data.components || []) {
    for (const component of row.components || []) {
      result[component.custom_id] = component.value || "";
    }
  }

  return result;
}

function validYes(value) {
  const v = String(value || "").trim().toLowerCase();
  return v === "y" || v === "yes";
}

// ----------------------------------------
// USERNAME FORMATTING
// ----------------------------------------

function formatUsernamePlatform(value) {
  const parts = String(value || "")
    .split(" - ")
    .map(part => part.trim());

  if (parts.length < 2) return String(value || "").trim();

  const platforms = [
    "roblox",
    "minecraft",
    "steam",
    "fortnite",
    "discord",
    "xbox",
    "playstation",
    "mobile",
    "pc"
  ];

  // Convert old Platform - Username templates.
  if (platforms.includes(parts[0].toLowerCase())) {
    return parts.slice(1).join(" - ") + " - " + parts[0];
  }

  return parts.join(" - ");
}

// ----------------------------------------
// COMPONENTS V2 LOBBY CARD
// ----------------------------------------

function textDisplay(content) {
  return {
    type: 10,
    content
  };
}

function separator() {
  return {
    type: 14,
    divider: true,
    spacing: 1
  };
}

function lobbyComponents(values, user) {
  const username = formatUsernamePlatform(values.username);

  const components = [
    textDisplay("# " + values.lobby_name),
    textDisplay("Hosted by " + username),
    separator(),
    textDisplay(
      "**Description:**\n" +
      [
        values.desc1,
        values.desc2,
        values.desc3,
        values.desc4,
        values.desc5
      ]
        .filter(value => String(value || "").trim())
        .join("\n")
    ),
    separator()
  ];

  if (validYes(values.discord_dm)) {
    components.push(
      textDisplay(
        "*Discord DM: " +
        (user.global_name || user.username) +
        " (<@" + user.id + ">)*"
      )
    );

    components.push(separator());
  }

  return [
    {
      type: 17,
      accent_color: BLUE,
      components
    }
  ];
}

function lobbyTextLength(values, user) {
  const descriptions = [
    values.desc1,
    values.desc2,
    values.desc3,
    values.desc4,
    values.desc5
  ].filter(value => String(value || "").trim());

  let content =
    "# " + values.lobby_name +
    "\nHosted by " + formatUsernamePlatform(values.username) +
    "\nDescription:\n" + descriptions.join("\n");

  if (validYes(values.discord_dm)) {
    content +=
      "\nDiscord DM: " +
      (user.global_name || user.username) +
      " (<@" + user.id + ">)";
  }

  return content.length;
}

function lobbyMessagePayload(values, user) {
  return {
    flags: COMPONENTS_V2,
    components: lobbyComponents(values, user),
    allowed_mentions: {
      parse: [],
      users: validYes(values.discord_dm) ? [user.id] : []
    }
  };
}

async function publishLobby(env, values, user) {
  return await discord(
    env,
    "/channels/" + env.LOBBIES_CHANNEL_ID + "/messages",
    {
      method: "POST",
      body: JSON.stringify(
        lobbyMessagePayload(values, user)
      )
    }
  );
}

// ----------------------------------------
// SIGNATURE VERIFICATION
// ----------------------------------------

async function verifyRequest(request, body, publicKey) {
  const signature = request.headers.get("X-Signature-Ed25519");
  const timestamp = request.headers.get("X-Signature-Timestamp");

  if (!signature || !timestamp || !publicKey) return false;

  try {
    const hexToBytes = hex =>
      new Uint8Array(
        hex.match(/.{2}/g).map(byte => parseInt(byte, 16))
      );

    const key = await crypto.subtle.importKey(
      "raw",
      hexToBytes(publicKey),
      { name: "Ed25519" },
      false,
      ["verify"]
    );

    return await crypto.subtle.verify(
      "Ed25519",
      key,
      hexToBytes(signature),
      new TextEncoder().encode(timestamp + body)
    );
  } catch {
    return false;
  }
}

// ----------------------------------------
// DATABASE CONNECTION
// ----------------------------------------

async function database(env, action, data = {}) {
  const id = env.LOBBY_DB.idFromName("lobbybot-main");
  const stub = env.LOBBY_DB.get(id);

  const response = await stub.fetch(
    "https://database/" + action,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(data)
    }
  );

  const result = await response.json();

  if (!response.ok) {
    throw new Error(result.error || "Database error");
  }

  return result;
}

// ----------------------------------------
// FORM HANDLING
// ----------------------------------------

async function showFirstModal(env, interaction, mode, values = {}) {
  const token = crypto.randomUUID().replace(/-/g, "");

  await database(env, "draft/create", {
    token,
    userId: getUser(interaction).id,
    mode,
    values
  });

  return modal(
    "lb:form1:" + token,
    mode === "create" ? "Create Lobby (1/2)" : "Settings (1/2)",
    [
      textInput("lobby_name", "Lobby name:", 1, true, values.lobby_name || "", 100),
      textInput("desc1", "Description:", 2, true, values.desc1 || ""),
      textInput("desc2", "Description 2 (Optional):", 2, false, values.desc2 || ""),
      textInput("desc3", "Description 3 (Optional):", 2, false, values.desc3 || ""),
      textInput("desc4", "Description 4 (Optional):", 2, false, values.desc4 || "")
    ]
  );
}

async function showSecondModal(token, values = {}) {
  return modal(
    "lb:form2:" + token,
    "Lobby Details (2/2)",
    [
      textInput("desc5", "Description 5 (Optional):", 2, false, values.desc5 || ""),
      textInput(
        "username",
        "Username - Platform:",
        1,
        true,
        values.username || "",
        100
      ),
      textInput(
        "discord_dm",
        "Discord DM, Yes (Y) or No (N) (Optional):",
        1,
        false,
        values.discord_dm || "",
        3
      )
    ]
  );
}

// ----------------------------------------
// COMPLETE FORM SUBMISSION
// ----------------------------------------

async function finishForm(env, interaction, token, submitted) {
  const user = getUser(interaction);
  const userId = user.id;

  const draft = await database(env, "draft/get", { token });

  if (!draft || draft.userId !== userId) {
    return ephemeral("This form has expired. Please start again.");
  }

  const values = {
    ...draft.values,
    ...submitted
  };

  if (!String(values.lobby_name || "").trim()) {
    return ephemeral("Lobby name is required.");
  }

  if (!String(values.desc1 || "").trim()) {
    return ephemeral("Description is required.");
  }

  if (!String(values.username || "").trim()) {
    return ephemeral("Username is required.");
  }

  if (lobbyTextLength(values, user) > 6000) {
    return ephemeral("Your lobby message is too long. Please shorten your descriptions.");
  }

  const existing = await database(env, "lobby/get", { userId });

  if (draft.mode === "create" && existing) {
    return ephemeral("You already have an active lobby.");
  }

  if (draft.mode === "settings" && !existing) {
    return ephemeral("You don't have an active lobby to edit.");
  }

  if (draft.mode === "settings") {
    const oldMessage = await discord(
      env,
      "/channels/" + env.LOBBIES_CHANNEL_ID +
      "/messages/" + existing.messageId
    ).catch(() => null);

    if (!oldMessage) {
      await database(env, "lobby/delete", { userId });
      return ephemeral("Your old lobby message no longer exists. Please create a new lobby.");
    }

    await discord(
      env,
      "/channels/" + env.LOBBIES_CHANNEL_ID +
      "/messages/" + existing.messageId,
      {
        method: "PATCH",
        body: JSON.stringify({
          content: null,
          flags: COMPONENTS_V2,
          components: lobbyComponents(values, user),
          allowed_mentions: {
            parse: [],
            users: validYes(values.discord_dm) ? [user.id] : []
          }
        })
      }
    );

    await database(env, "template/save", { userId, values });
    await database(env, "draft/delete", { token });

    return ephemeral("Your lobby settings have been updated!");
  }

  const message = await publishLobby(env, values, user);

  const saved = await database(env, "lobby/create", {
    userId,
    messageId: message.id,
    values,
    expiresAt: Date.now() + HOUR
  });

  if (!saved.ok) {
    await discord(
      env,
      "/channels/" + env.LOBBIES_CHANNEL_ID +
      "/messages/" + message.id,
      { method: "DELETE" }
    ).catch(() => null);

    return ephemeral("You already have an active lobby.");
  }

  await database(env, "template/save", { userId, values });
  await database(env, "draft/delete", { token });

  return ephemeral("Your lobby has been created! It will expire in 1 hour.");
}

// ----------------------------------------
// BUTTON HANDLING
// ----------------------------------------

async function handleButton(env, interaction, customId) {
  const user = getUser(interaction);
  const userId = user.id;

  // Continue from first modal.
  if (customId.startsWith("lb:continue:")) {
    const token = customId.slice("lb:continue:".length);
    const draft = await database(env, "draft/get", { token });

    if (!draft || draft.userId !== userId) {
      return ephemeral("This form has expired. Please start again.");
    }

    return await showSecondModal(token, draft.values);
  }

  // CREATE
  if (customId === "lb:create") {
    const active = await database(env, "lobby/get", { userId });

    if (active) {
      return ephemeral("You already have an active lobby. Use Settings or Delete first.");
    }

    const template = await database(env, "template/get", { userId });

    return await showFirstModal(
      env,
      interaction,
      "create",
      template || {}
    );
  }

  // RESEND
  if (customId === "lb:resend") {
    const active = await database(env, "lobby/get", { userId });

    if (!active) {
      return ephemeral("You don't have an active lobby to resend.");
    }

    const cooldown = await database(env, "cooldown/check", { userId });

    if (!cooldown.allowed) {
      return ephemeral(
        "Please wait " + cooldown.remaining +
        " seconds before resending."
      );
    }

    const oldMessage = await discord(
      env,
      "/channels/" + env.LOBBIES_CHANNEL_ID +
      "/messages/" + active.messageId
    ).catch(() => null);

    if (!oldMessage) {
      await database(env, "lobby/delete", { userId });
      return ephemeral("Your lobby message no longer exists. Please create a new lobby.");
    }

    await discord(
      env,
      "/channels/" + env.LOBBIES_CHANNEL_ID +
      "/messages/" + active.messageId,
      { method: "DELETE" }
    );

    const message = await publishLobby(env, active.values, user);

    await database(env, "lobby/resend", {
      userId,
      messageId: message.id,
      expiresAt: Date.now() + HOUR
    });

    await database(env, "cooldown/set", { userId });

    return ephemeral("Your lobby has been bumped to the bottom and renewed for 1 hour.");
  }

  // SETTINGS
  if (customId === "lb:settings") {
    const active = await database(env, "lobby/get", { userId });

    if (!active) {
      return ephemeral("You need an active lobby before changing settings.");
    }

    return ephemeral(
      "You can change your lobby settings here.",
      [
        actionRow(
          button("lb:settings:open", "Change your setting", "⚙️", 1)
        )
      ]
    );
  }

  if (customId === "lb:settings:open") {
    const active = await database(env, "lobby/get", { userId });

    if (!active) {
      return ephemeral("You don't have an active lobby to edit.");
    }

    return await showFirstModal(
      env,
      interaction,
      "settings",
      active.values
    );
  }

  // DELETE
  if (customId === "lb:delete") {
    const active = await database(env, "lobby/get", { userId });

    if (!active) {
      return ephemeral("You don't have an active lobby to delete.");
    }

    await discord(
      env,
      "/channels/" + env.LOBBIES_CHANNEL_ID +
      "/messages/" + active.messageId,
      { method: "DELETE" }
    ).catch(() => null);

    await database(env, "lobby/delete", { userId });

    return ephemeral("Your active lobby has been deleted. Your saved settings remain available.");
  }

  return ephemeral("Unknown button.");
}

// ----------------------------------------
// INTERACTIONS
// ----------------------------------------

async function handleInteraction(env, interaction) {
  // PING
  if (interaction.type === 1) {
    return { type: 1 };
  }

  // SLASH COMMAND
  if (interaction.type === 2) {
    if (interaction.data.name === "setup") {
      const permissions = BigInt(
        interaction.member?.permissions || "0"
      );

      if ((permissions & 8n) === 0n) {
        return ephemeral("Only server administrators can use this command.");
      }

      await discord(
        env,
        "/channels/" + env.CREATE_CHANNEL_ID + "/messages",
        {
          method: "POST",
          body: JSON.stringify({
            content:
              "Create Lobby\n" +
              "Welcome to LB-Create! Feel free to tap one of the buttons below to get started:",
            components: [
              actionRow(
                button("lb:create", "Create", "➕", 1),
                button("lb:resend", "Resend", "🔄", 2)
              ),
              actionRow(
                button("lb:settings", "Settings", "⚙️", 2),
                button("lb:delete", "Delete", "🗑️", 4)
              )
            ]
          })
        }
      );

      return ephemeral("Lobby control panel posted in <#" + env.CREATE_CHANNEL_ID + ">.");
    }

    return ephemeral("Unknown command.");
  }

  // BUTTON
  if (interaction.type === 3) {
    return await handleButton(
      env,
      interaction,
      interaction.data.custom_id
    );
  }

  // MODAL SUBMISSION
  if (interaction.type === 5) {
    const customId = interaction.data.custom_id;
    const fields = getFields(interaction.data);

    // FIRST MODAL
    if (customId.startsWith("lb:form1:")) {
      const token = customId.slice("lb:form1:".length);
      const draft = await database(env, "draft/get", { token });

      if (!draft || draft.userId !== getUser(interaction).id) {
        return ephemeral("This form has expired. Please start again.");
      }

      const values = {
        ...draft.values,
        ...fields
      };

      await database(env, "draft/update", {
        token,
        values
      });

      return ephemeral(
        "Part 1 saved! Continue to complete your lobby details.",
        [
          actionRow(
            button(
              "lb:continue:" + token,
              "Continue",
              "➡️",
              1
            )
          )
        ]
      );
    }

    // SECOND MODAL
    if (customId.startsWith("lb:form2:")) {
      const token = customId.slice("lb:form2:".length);

      return await finishForm(
        env,
        interaction,
        token,
        fields
      );
    }
  }

  return ephemeral("Unsupported interaction.");
}

// ----------------------------------------
// SLASH COMMAND REGISTRATION
// ----------------------------------------

async function registerCommands(env) {
  return await discord(
    env,
    "/applications/" + env.DISCORD_APPLICATION_ID +
    "/guilds/" + env.GUILD_ID + "/commands",
    {
      method: "PUT",
      body: JSON.stringify([
        {
          name: "setup",
          description: "Post the LobbyBot control panel",
          type: 1,
          default_member_permissions: "8"
        }
      ])
    }
  );
}

// ----------------------------------------
// DURABLE OBJECT DATABASE
// ----------------------------------------

export class LobbyDatabase {
  constructor(ctx, env) {
    this.ctx = ctx;
    this.env = env;
  }

  async readState() {
    return (await this.ctx.storage.get("state")) || {
      lobbies: {},
      drafts: {},
      templates: {},
      cooldowns: {}
    };
  }

  async updateState(callback) {
    return await this.ctx.storage.transaction(async txn => {
      const state = (await txn.get("state")) || {
        lobbies: {},
        drafts: {},
        templates: {},
        cooldowns: {}
      };

      const result = callback(state);

      await txn.put("state", state);

      return result;
    });
  }

  async scheduleExpiry() {
    const state = await this.readState();

    const expiries = Object.values(state.lobbies)
      .map(lobby => lobby.expiresAt)
      .filter(Boolean);

    if (expiries.length) {
      await this.ctx.storage.setAlarm(Math.min(...expiries));
    } else {
      await this.ctx.storage.deleteAlarm();
    }
  }

  async fetch(request) {
    const action = new URL(request.url).pathname.slice(1);
    const data = await request.json().catch(() => ({}));

    try {
      let result;

      if (action === "draft/create") {
        result = await this.updateState(state => {
          state.drafts[data.token] = {
            userId: data.userId,
            mode: data.mode,
            values: data.values || {},
            createdAt: Date.now()
          };

          return { ok: true };
        });
      }

      else if (action === "draft/get") {
        const state = await this.readState();
        result = state.drafts[data.token] || null;

        if (
          result &&
          Date.now() - result.createdAt > DRAFT_LIFETIME
        ) {
          await this.updateState(state => {
            delete state.drafts[data.token];
          });

          result = null;
        }
      }

      else if (action === "draft/update") {
        result = await this.updateState(state => {
          if (state.drafts[data.token]) {
            state.drafts[data.token].values = data.values;
          }

          return { ok: true };
        });
      }

      else if (action === "draft/delete") {
        result = await this.updateState(state => {
          delete state.drafts[data.token];
          return { ok: true };
        });
      }

      else if (action === "template/get") {
        const state = await this.readState();
        result = state.templates[data.userId] || null;
      }

      else if (action === "template/save") {
        result = await this.updateState(state => {
          state.templates[data.userId] = data.values;
          return { ok: true };
        });
      }

      else if (action === "lobby/get") {
        const state = await this.readState();
        result = state.lobbies[data.userId] || null;
      }

      else if (action === "lobby/create") {
        result = await this.updateState(state => {
          if (state.lobbies[data.userId]) {
            return { ok: false };
          }

          state.lobbies[data.userId] = {
            messageId: data.messageId,
            values: data.values,
            expiresAt: data.expiresAt
          };

          return { ok: true };
        });

        if (result.ok) {
          await this.scheduleExpiry();
        }
      }

      else if (action === "lobby/resend") {
        result = await this.updateState(state => {
          if (!state.lobbies[data.userId]) {
            return { ok: false };
          }

          state.lobbies[data.userId].messageId = data.messageId;
          state.lobbies[data.userId].expiresAt = data.expiresAt;

          return { ok: true };
        });

        await this.scheduleExpiry();
      }

      else if (action === "lobby/delete") {
        result = await this.updateState(state => {
          delete state.lobbies[data.userId];
          return { ok: true };
        });

        await this.scheduleExpiry();
      }

      else if (action === "cooldown/check") {
        const state = await this.readState();
        const last = state.cooldowns[data.userId] || 0;

        const remaining = Math.ceil(
          (last + RESEND_COOLDOWN - Date.now()) / 1000
        );

        result = {
          allowed: remaining <= 0,
          remaining: Math.max(0, remaining)
        };
      }

      else if (action === "cooldown/set") {
        result = await this.updateState(state => {
          state.cooldowns[data.userId] = Date.now();
          return { ok: true };
        });
      }

      else {
        return json({ error: "Unknown database action" }, 404);
      }

      return json(result);

    } catch (error) {
      return json({ error: error.message }, 500);
    }
  }

  async alarm() {
    const state = await this.readState();
    const now = Date.now();

    for (const [userId, lobby] of Object.entries(state.lobbies)) {
      if (lobby.expiresAt > now) continue;

      await discord(
        this.env,
        "/channels/" + this.env.LOBBIES_CHANNEL_ID +
        "/messages/" + lobby.messageId,
        { method: "DELETE" }
      ).catch(() => null);

      await this.updateState(current => {
        if (
          current.lobbies[userId] &&
          current.lobbies[userId].messageId === lobby.messageId
        ) {
          delete current.lobbies[userId];
        }
      });
    }

    await this.scheduleExpiry();
  }
}

// ----------------------------------------
// WORKER ENTRY POINT
// ----------------------------------------

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (request.method === "GET" && url.pathname === "/") {
      return json({
        bot: "LobbyBot",
        version: VERSION,
        status: "online"
      });
    }

    if (request.method === "GET" && url.pathname === "/register") {
      try {
        await registerCommands(env);

        return json({
          success: true,
          message: "LobbyBot slash command registered."
        });
      } catch (error) {
        return json({ error: error.message }, 500);
      }
    }

    if (request.method !== "POST" || url.pathname !== "/") {
      return json({ error: "Not found" }, 404);
    }

    const body = await request.text();

    const valid = await verifyRequest(
      request,
      body,
      env.DISCORD_PUBLIC_KEY
    );

    if (!valid) {
      return new Response("Invalid request signature", {
        status: 401
      });
    }

    let interaction;

    try {
      interaction = JSON.parse(body);
    } catch {
      return json({ error: "Invalid JSON" }, 400);
    }

    try {
      const response = await handleInteraction(env, interaction);
      return json(response);
    } catch (error) {
      return json(
        ephemeral("Something went wrong: " + error.message)
      );
    }
  }
};
