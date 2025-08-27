(() => {
  const serverUrlInput = document.getElementById("serverUrl");
  const roomInput = document.getElementById("roomId");
  const passInput = document.getElementById("passphrase");
  const joinBtn = document.getElementById("joinBtn");
  const pushBtn = document.getElementById("pushBtn");
  const status = document.getElementById("status");
  const itemsDiv = document.getElementById("items");

  let ws = null;
  let room = null;
  let derivedKey = null;

  // helpers: base64
  function toBase64(buf) {
    return btoa(String.fromCharCode(...new Uint8Array(buf)));
  }
  function fromBase64(s) {
    const str = atob(s);
    const arr = new Uint8Array(str.length);
    for (let i = 0; i < str.length; i++) arr[i] = str.charCodeAt(i);
    return arr.buffer;
  }

  async function deriveKey(roomId, passphrase) {
    // Combine roomId and passphrase into one secret
    const enc = new TextEncoder();
    const secret = enc.encode((passphrase || "") + "|" + (roomId || ""));
    // Use PBKDF2 with a constant salt that is same for both sides — roomId already combined.
    const salt = enc.encode("clipboardroom-salt-v1");
    const keyMaterial = await crypto.subtle.importKey(
      "raw",
      secret,
      { name: "PBKDF2" },
      false,
      ["deriveKey"]
    );
    const key = await crypto.subtle.deriveKey(
      { name: "PBKDF2", salt, iterations: 250000, hash: "SHA-256" },
      keyMaterial,
      { name: "AES-GCM", length: 256 },
      false,
      ["encrypt", "decrypt"]
    );
    return key;
  }

  async function encryptText(key, plaintext) {
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const enc = new TextEncoder();
    const ct = await crypto.subtle.encrypt(
      { name: "AES-GCM", iv },
      key,
      enc.encode(plaintext)
    );
    return { iv: toBase64(iv), ct: toBase64(ct) };
  }

  async function decryptText(key, iv_b64, ct_b64) {
    try {
      const iv = new Uint8Array(fromBase64(iv_b64));
      const ct = fromBase64(ct_b64);
      const plainBuf = await crypto.subtle.decrypt(
        { name: "AES-GCM", iv },
        key,
        ct
      );
      const dec = new TextDecoder();
      return dec.decode(plainBuf);
    } catch (e) {
      console.error("decrypt failed", e);
      return null;
    }
  }

  function addItemToUI(msg) {
    // msg: {id, from, iv, ct, ts}
    const el = document.createElement("div");
    el.className = "item";
    el.innerHTML = `
      <div><strong>From:</strong> ${msg.from || "unknown"}</div>
      <div class="small">${new Date(msg.ts).toLocaleString()}</div>
      <div style="margin-top:8px">
        <button class="copyBtn">Decrypt & copy to clipboard</button>
        <button class="previewBtn">Decrypt & preview</button>
      </div>
      <div class="small preview" style="margin-top:8px"></div>
    `;

    const copyBtn = el.querySelector(".copyBtn");
    const previewBtn = el.querySelector(".previewBtn");
    const previewDiv = el.querySelector(".preview");

    copyBtn.addEventListener("click", async () => {
      if (!derivedKey) {
        alert("Not joined");
        return;
      }
      const pt = await decryptText(derivedKey, msg.iv, msg.ct);
      if (pt === null) {
        alert("Decryption failed — wrong passphrase/room?");
        return;
      }
      try {
        await navigator.clipboard.writeText(pt);
        alert("Copied to clipboard");
      } catch (e) {
        alert("Failed to write clipboard: " + e);
      }
    });

    previewBtn.addEventListener("click", async () => {
      if (!derivedKey) {
        alert("Not joined");
        return;
      }
      const pt = await decryptText(derivedKey, msg.iv, msg.ct);
      if (pt === null) {
        previewDiv.textContent = "Decryption failed — wrong passphrase/room?";
        return;
      }
      previewDiv.textContent = pt;
    });

    itemsDiv.prepend(el);
  }

  joinBtn.addEventListener("click", async () => {
    const url = serverUrlInput.value.trim();
    room = roomInput.value.trim();
    const pass = passInput.value;
    if (!url || !room) {
      alert("Provide server URL and room ID");
      return;
    }
    status.textContent = "Connecting...";
    try {
      derivedKey = await deriveKey(room, pass);
    } catch (e) {
      console.error(e);
      alert("Key derivation failed");
      return;
    }

    // open ws
    ws = new WebSocket(url);
    ws.addEventListener("open", () => {
      status.textContent = "Connected — joined " + room;
      pushBtn.disabled = false;
      // send join
      ws.send(JSON.stringify({ type: "join", room }));
    });
    ws.addEventListener("message", (e) => {
      try {
        const data = JSON.parse(e.data);
        if (data.type === "clipboard_push" && data.room === room) {
          // store ciphertext message in UI
          addItemToUI({
            id: data.id,
            from: data.from,
            iv: data.iv,
            ct: data.ct,
            ts: data.ts,
          });
        }
      } catch (err) {
        console.error(err);
      }
    });
    ws.addEventListener("close", () => {
      status.textContent = "Disconnected";
      pushBtn.disabled = true;
    });
    ws.addEventListener("error", (ev) => {
      console.error("ws err", ev);
      status.textContent = "WS error";
    });
  });

  pushBtn.addEventListener("click", async () => {
    if (!ws || ws.readyState !== WebSocket.OPEN) {
      alert("Not connected");
      return;
    }
    if (!room) {
      alert("Not joined");
      return;
    }
    // read clipboard (user gesture required)
    let text = "";
    try {
      console.log("reading clipboard...");
      text = "#3";
      text = await navigator.clipboard.readText();
    } catch (e) {
      alert("Failed to read clipboard: " + e);
      return;
    }
    // small size guard
    if (text.length > 20000) {
      if (!confirm("Clipboard is big (>20KB). Continue?")) return;
    }
    const enc = await encryptText(derivedKey, text);
    const msg = {
      type: "clipboard_push",
      room,
      iv: enc.iv,
      ct: enc.ct,
      ts: Date.now(),
      from: "anonymous",
    };
    ws.send(JSON.stringify(msg));
    // locally add to UI too
    addItemToUI({
      id: "local-" + Date.now(),
      from: "me",
      iv: enc.iv,
      ct: enc.ct,
      ts: Date.now(),
    });
  });
})();
