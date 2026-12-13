/**
 * Leitor binário client-side do save do Pokémon Ultra Moon / Ultra Sun (Gen 7) para Azahar.
 * Lê o arquivo 'main' diretamente no navegador usando DataView e File System Access API.
 */
(function (global) {
  const SIZE_USUM = 0x6cc00; // 445.440 bytes
  const SIZE_SM = 0x6be00;   // 441.856 bytes

  const OFFSETS_USUM = { party: 0x01600, boxes: 0x05200 };
  const OFFSETS_SM = { party: 0x01400, boxes: 0x04e00 };

  function isValidPk7(view, offset, length) {
    if (offset + 232 > length) return false;

    const ec = view.getUint32(offset + 0x00, true);
    const sanity = view.getUint16(offset + 0x04, true);
    const checksum = view.getUint16(offset + 0x06, true);
    const species = view.getUint16(offset + 0x08, true);

    if (ec === 0 || sanity !== 0 || species === 0 || species > 807) {
      return false;
    }

    // Soma das 112 words de 16 bits entre 0x08 e 0xE8
    let sum = 0;
    for (let pos = 0x08; pos < 0xe8; pos += 2) {
      sum = (sum + view.getUint16(offset + pos, true)) & 0xffff;
    }
    return sum === checksum;
  }

  function decodeUtf16Le(view, start, byteLen) {
    let out = "";
    for (let i = 0; i < byteLen; i += 2) {
      const code = view.getUint16(start + i, true);
      if (code === 0) break;
      out += String.fromCharCode(code);
    }
    return out.trim();
  }

  function parsePk7Slot(view, offset, slotLength, locationType, slot, boxNumber) {
    if (!isValidPk7(view, offset, view.byteLength)) return null;

    const ec = view.getUint32(offset + 0x00, true);
    const speciesId = view.getUint16(offset + 0x08, true);
    const heldItem = view.getUint16(offset + 0x0a, true);
    const pid = view.getUint32(offset + 0x18, true);
    const nature = view.getUint8(offset + 0x1c);
    const flags1d = view.getUint8(offset + 0x1d);
    const formId = (flags1d >> 3) & 0x1f;

    const nickname = decodeUtf16Le(view, offset + 0x40, 0x1a);

    const ivFlags = view.getUint32(offset + 0x74, true);
    const isEgg = Boolean((ivFlags >>> 30) & 1);

    const eggLocation = view.getUint16(offset + 0xd8, true);
    const metLocation = view.getUint16(offset + 0xda, true);
    const ballId = view.getUint8(offset + 0xdc);
    const metLevel = view.getUint8(offset + 0xdd) & 0x7f;
    const versionId = view.getUint8(offset + 0xdf);

    const uid =
      ec.toString(16).padStart(8, "0") + "_" + pid.toString(16).padStart(8, "0");

    const entry = {
      uid,
      species_id: speciesId,
      form_id: formId,
      nickname,
      held_item: heldItem,
      nature,
      ball_id: ballId,
      met_location: metLocation,
      egg_location: eggLocation,
      met_level: metLevel,
      is_egg: isEgg,
      version_id: versionId,
      location_type: locationType,
      box_number: boxNumber,
      slot,
      current_hp: null,
      max_hp: null,
      level: null,
    };

    if (locationType === "party" && slotLength >= 260 && offset + 260 <= view.byteLength) {
      entry.level = view.getUint8(offset + 0xec);
      entry.current_hp = view.getUint16(offset + 0xf0, true);
      entry.max_hp = view.getUint16(offset + 0xf2, true);
    }

    return entry;
  }

  function parseSaveBuffer(arrayBuffer) {
    const view = new DataView(arrayBuffer);
    const size = arrayBuffer.byteLength;

    let offsets = OFFSETS_USUM;
    let gameEdition = "ultra-moon";

    if (size === SIZE_SM) {
      offsets = OFFSETS_SM;
      gameEdition = "moon";
    }

    const pokemons = [];

    // 1. Party (6 slots de 260 bytes)
    for (let i = 0; i < 6; i++) {
      const start = offsets.party + i * 260;
      const parsed = parsePk7Slot(view, start, 260, "party", i + 1, null);
      if (parsed) pokemons.push(parsed);
    }

    // 2. Boxes do PC (32 boxes x 30 slots x 232 bytes)
    for (let box = 0; box < 32; box++) {
      for (let slot = 0; slot < 30; slot++) {
        const start = offsets.boxes + (box * 30 + slot) * 232;
        const parsed = parsePk7Slot(view, start, 232, "box", slot + 1, box + 1);
        if (parsed) pokemons.push(parsed);
      }
    }

    return {
      game_edition: gameEdition,
      save_size: size,
      count: pokemons.length,
      pokemons,
    };
  }

  // Persistência leve do FileSystemFileHandle em IndexedDB para reconectar com 1 clique
  const DB_NAME = "azahar_soullink_db";
  const STORE_NAME = "handles";

  function openHandleDb() {
    return new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => {
        req.result.createObjectStore(STORE_NAME);
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }

  async function saveHandleToDb(handle) {
    try {
      const db = await openHandleDb();
      const tx = db.transaction(STORE_NAME, "readwrite");
      tx.objectStore(STORE_NAME).put(handle, "main_save");
    } catch {
      // Ignora em modo anônimo
    }
  }

  async function loadHandleFromDb() {
    try {
      const db = await openHandleDb();
      return await new Promise((resolve) => {
        const tx = db.transaction(STORE_NAME, "readonly");
        const req = tx.objectStore(STORE_NAME).get("main_save");
        req.onsuccess = () => resolve(req.result || null);
        req.onerror = () => resolve(null);
      });
    } catch {
      return null;
    }
  }

  global.Pk7Reader = {
    parseSaveBuffer,
    saveHandleToDb,
    loadHandleFromDb,
    supportsFileSystemAccess: typeof window.showOpenFilePicker === "function" && window.isSecureContext,
  };
})(window);
