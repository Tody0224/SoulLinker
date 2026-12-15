// Dados oficiais de progressão da 3ª Geração (Emerald / FireRed):
// - Level Caps por ginásio (0 a 8 insígnias)
// - Taxas de crescimento de XP e fórmula exata EXP_FOR_LEVEL
// - Catálogo completo de itens importantes/raros da Gen 3

export const GYM_LEVEL_CAPS = {
  emerald: [
    { badges: 0, cap: 15, gym: '1º Ginásio (Roxanne)', badgeName: 'Pedra' },
    { badges: 1, cap: 19, gym: '2º Ginásio (Brawly)', badgeName: 'Punho' },
    { badges: 2, cap: 24, gym: '3º Ginásio (Wattson)', badgeName: 'Dínamo' },
    { badges: 3, cap: 29, gym: '4º Ginásio (Flannery)', badgeName: 'Calor' },
    { badges: 4, cap: 31, gym: '5º Ginásio (Norman)', badgeName: 'Equilíbrio' },
    { badges: 5, cap: 33, gym: '6º Ginásio (Winona)', badgeName: 'Pena' },
    { badges: 6, cap: 42, gym: '7º Ginásio (Tate & Liza)', badgeName: 'Mente' },
    { badges: 7, cap: 46, gym: '8º Ginásio (Juan)', badgeName: 'Chuva' },
    { badges: 8, cap: 58, gym: 'Campeão (Wallace)', badgeName: 'Liga Hoenn' }
  ],
  firered: [
    { badges: 0, cap: 14, gym: '1º Ginásio (Brock)', badgeName: 'Rocha' },
    { badges: 1, cap: 21, gym: '2º Ginásio (Misty)', badgeName: 'Cascata' },
    { badges: 2, cap: 24, gym: '3º Ginásio (Lt. Surge)', badgeName: 'Trovão' },
    { badges: 3, cap: '29', capNum: 29, gym: '4º Ginásio (Erika)', badgeName: 'Arco-Íris' },
    { badges: 4, cap: 43, gym: '5º Ginásio (Koga)', badgeName: 'Alma' },
    { badges: 5, cap: 43, gym: '6º Ginásio (Sabrina)', badgeName: 'Pântano' },
    { badges: 6, cap: 47, gym: '7º Ginásio (Blaine)', badgeName: 'Vulcão' },
    { badges: 7, cap: 50, gym: '8º Ginásio (Giovanni)', badgeName: 'Terra' },
    { badges: 8, cap: 63, gym: 'Campeão (Rival)', badgeName: 'Liga Kanto' }
  ].map((entry) => ({
    badges: entry.badges,
    cap: Number(entry.capNum ?? entry.cap),
    gym: entry.gym,
    badgeName: entry.badgeName
  }))
};

export function getLevelCapInfo(gameVersion = 'emerald', badgesCount = 0) {
  const table = GYM_LEVEL_CAPS[gameVersion === 'firered' ? 'firered' : 'emerald'];
  const clampedBadges = Math.max(0, Math.min(8, Math.floor(Number(badgesCount) || 0)));
  return table[clampedBadges] || table[table.length - 1];
}

// Códigos oficiais de Growth Rate da 3ª Geração:
// 0: Medium Fast, 1: Erratic, 2: Fluctuating, 3: Medium Slow, 4: Fast, 5: Slow
export const GROWTH_RATES = {
  MEDIUM_FAST: 0,
  ERRATIC: 1,
  FLUCTUATING: 2,
  MEDIUM_SLOW: 3,
  FAST: 4,
  SLOW: 5
};

const ERRATIC_SPECIES = [
  276, 277, 290, 291, 292, 313, 333, 334, 335, 345, 346, 347, 348, 349, 350, 366, 367, 368
];

const FLUCTUATING_SPECIES = [
  285, 286, 296, 297, 314, 316, 317, 320, 321, 336, 341, 342
];

const MEDIUM_SLOW_SPECIES = [
  1, 2, 3, 4, 5, 6, 7, 8, 9,
  16, 17, 18,
  29, 30, 31, 32, 33, 34,
  43, 44, 45,
  54, 55, 60, 61, 62, 63, 64, 65, 66, 67, 68, 69, 70, 71, 74, 75, 76,
  92, 93, 94,
  151, 152, 153, 154, 155, 156, 157, 158, 159, 160,
  179, 180, 181, 182, 186, 251,
  252, 253, 254, 255, 256, 257, 258, 259, 260,
  270, 271, 272, 273, 274, 275,
  293, 294, 295, 315, 351, 352, 359
];

const FAST_SPECIES = [
  35, 36, 39, 40,
  113, 173, 174, 175, 176,
  165, 166, 167, 168, 183, 184, 190, 200, 209, 210, 222, 225, 235, 242,
  298, 300, 301, 302, 303, 311, 312, 325, 326, 327, 353, 354, 355, 356, 358, 370
];

const SLOW_SPECIES = [
  58, 59, 72, 73, 79, 80, 90, 91, 102, 103, 111, 112, 120, 121, 127, 128,
  129, 130, 131, 142, 143, 144, 145, 146, 147, 148, 149, 150,
  170, 171, 199, 204, 205, 214, 215, 220, 221, 226, 227, 228, 229,
  241, 243, 244, 245, 246, 247, 248, 249, 250,
  280, 281, 282, 287, 288, 289, 304, 305, 306, 309, 310, 318, 319,
  328, 329, 330, 357, 371, 372, 373, 374, 375, 376,
  377, 378, 379, 380, 381, 382, 383, 384, 385, 386
];

const GROWTH_RATE_MAP = new Uint8Array(387);
for (const id of ERRATIC_SPECIES) GROWTH_RATE_MAP[id] = GROWTH_RATES.ERRATIC;
for (const id of FLUCTUATING_SPECIES) GROWTH_RATE_MAP[id] = GROWTH_RATES.FLUCTUATING;
for (const id of MEDIUM_SLOW_SPECIES) GROWTH_RATE_MAP[id] = GROWTH_RATES.MEDIUM_SLOW;
for (const id of FAST_SPECIES) GROWTH_RATE_MAP[id] = GROWTH_RATES.FAST;
for (const id of SLOW_SPECIES) GROWTH_RATE_MAP[id] = GROWTH_RATES.SLOW;

export function getSpeciesGrowthRate(nationalDexId) {
  const id = Number(nationalDexId);
  if (!Number.isInteger(id) || id < 1 || id > 386) {
    return GROWTH_RATES.MEDIUM_FAST;
  }
  return GROWTH_RATE_MAP[id];
}

export function expForLevel(growthRate, level) {
  const n = Math.max(1, Math.min(100, Math.floor(Number(level) || 1)));
  if (n <= 1) return 0;

  switch (growthRate) {
    case GROWTH_RATES.MEDIUM_FAST:
      return n * n * n;

    case GROWTH_RATES.ERRATIC: {
      if (n < 50) return Math.floor((n * n * n * (100 - n)) / 50);
      if (n < 68) return Math.floor((n * n * n * (150 - n)) / 100);
      if (n < 98) return Math.floor((n * n * n * Math.floor((1911 - 10 * n) / 3)) / 500);
      return Math.floor((n * n * n * (160 - n)) / 100);
    }

    case GROWTH_RATES.FLUCTUATING: {
      if (n < 15) return Math.floor((n * n * n * (Math.floor((n + 1) / 3) + 24)) / 50);
      if (n < 36) return Math.floor((n * n * n * (n + 14)) / 50);
      return Math.floor((n * n * n * (Math.floor(n / 2) + 32)) / 50);
    }

    case GROWTH_RATES.MEDIUM_SLOW: {
      const val = Math.floor(1.2 * n * n * n) - 15 * n * n + 100 * n - 140;
      return Math.max(0, val);
    }

    case GROWTH_RATES.FAST:
      return Math.floor((4 * n * n * n) / 5);

    case GROWTH_RATES.SLOW:
      return Math.floor((5 * n * n * n) / 4);

    default:
      return n * n * n;
  }
}

export function levelFromExp(growthRate, exp) {
  const target = Math.max(0, Number(exp) || 0);
  let lvl = 1;
  for (let n = 2; n <= 100; n++) {
    if (expForLevel(growthRate, n) <= target) {
      lvl = n;
    } else {
      break;
    }
  }
  return lvl;
}

const TM_NAMES = [
  'TM01 Focus Punch', 'TM02 Dragon Claw', 'TM03 Water Pulse', 'TM04 Calm Mind', 'TM05 Roar',
  'TM06 Toxic', 'TM07 Hail', 'TM08 Bulk Up', 'TM09 Bullet Seed', 'TM10 Hidden Power',
  'TM11 Sunny Day', 'TM12 Taunt', 'TM13 Ice Beam', 'TM14 Blizzard', 'TM15 Hyper Beam',
  'TM16 Light Screen', 'TM17 Protect', 'TM18 Rain Dance', 'TM19 Giga Drain', 'TM20 Safeguard',
  'TM21 Frustration', 'TM22 SolarBeam', 'TM23 Iron Tail', 'TM24 Thunderbolt', 'TM25 Thunder',
  'TM26 Earthquake', 'TM27 Return', 'TM28 Dig', 'TM29 Psychic', 'TM30 Shadow Ball',
  'TM31 Brick Break', 'TM32 Double Team', 'TM33 Reflect', 'TM34 Shock Wave', 'TM35 Flamethrower',
  'TM36 Sludge Bomb', 'TM37 Sandstorm', 'TM38 Fire Blast', 'TM39 Rock Tomb', 'TM40 Aerial Ace',
  'TM41 Torment', 'TM42 Facade', 'TM43 Secret Power', 'TM44 Rest', 'TM45 Attract',
  'TM46 Thief', 'TM47 Steel Wing', 'TM48 Skill Swap', 'TM49 Snatch', 'TM50 Overheat'
];

const HM_NAMES = [
  'HM01 Cut', 'HM02 Fly', 'HM03 Surf', 'HM04 Strength',
  'HM05 Flash', 'HM06 Rock Smash', 'HM07 Waterfall', 'HM08 Dive'
];

const NAMED_ITEMS = {
  1: { name: 'Master Ball', category: 'ball', important: true },
  2: { name: 'Ultra Ball', category: 'ball', important: false },
  3: { name: 'Great Ball', category: 'ball', important: false },
  4: { name: 'Poké Ball', category: 'ball', important: false },
  5: { name: 'Safari Ball', category: 'ball', important: false },
  6: { name: 'Net Ball', category: 'ball', important: false },
  7: { name: 'Dive Ball', category: 'ball', important: false },
  8: { name: 'Nest Ball', category: 'ball', important: false },
  9: { name: 'Repeat Ball', category: 'ball', important: false },
  10: { name: 'Timer Ball', category: 'ball', important: false },
  11: { name: 'Luxury Ball', category: 'ball', important: true },
  12: { name: 'Premier Ball', category: 'ball', important: false },
  13: { name: 'Potion', category: 'medicine', important: false },
  14: { name: 'Antidote', category: 'medicine', important: false },
  15: { name: 'Burn Heal', category: 'medicine', important: false },
  16: { name: 'Ice Heal', category: 'medicine', important: false },
  17: { name: 'Awakening', category: 'medicine', important: false },
  18: { name: 'Parlyz Heal', category: 'medicine', important: false },
  19: { name: 'Full Restore', category: 'medicine', important: true },
  20: { name: 'Max Potion', category: 'medicine', important: false },
  21: { name: 'Hyper Potion', category: 'medicine', important: false },
  22: { name: 'Super Potion', category: 'medicine', important: false },
  23: { name: 'Full Heal', category: 'medicine', important: false },
  24: { name: 'Revive', category: 'medicine', important: true },
  25: { name: 'Max Revive', category: 'medicine', important: true },
  26: { name: 'Fresh Water', category: 'medicine', important: false },
  27: { name: 'Soda Pop', category: 'medicine', important: false },
  28: { name: 'Lemonade', category: 'medicine', important: false },
  29: { name: 'Moomoo Milk', category: 'medicine', important: false },
  33: { name: 'Revival Herb', category: 'medicine', important: true },
  34: { name: 'Ether', category: 'medicine', important: false },
  35: { name: 'Max Ether', category: 'medicine', important: true },
  36: { name: 'Elixir', category: 'medicine', important: true },
  37: { name: 'Max Elixir', category: 'medicine', important: true },
  38: { name: 'Lava Cookie', category: 'medicine', important: false },
  45: { name: 'Sacred Ash', category: 'medicine', important: true },
  63: { name: 'HP Up', category: 'medicine', important: true },
  64: { name: 'Protein', category: 'medicine', important: true },
  65: { name: 'Iron', category: 'medicine', important: true },
  66: { name: 'Carbos', category: 'medicine', important: true },
  67: { name: 'Calcium', category: 'medicine', important: true },
  68: { name: 'Rare Candy', category: 'medicine', important: true },
  69: { name: 'PP Up', category: 'medicine', important: true },
  70: { name: 'Zinc', category: 'medicine', important: true },
  71: { name: 'PP Max', category: 'medicine', important: true },
  80: { name: 'Super Repel', category: 'other', important: false },
  81: { name: 'Max Repel', category: 'other', important: false },
  83: { name: 'Escape Rope', category: 'other', important: false },
  84: { name: 'Repel', category: 'other', important: false },
  93: { name: 'Sun Stone', category: 'stone', important: true },
  94: { name: 'Moon Stone', category: 'stone', important: true },
  95: { name: 'Fire Stone', category: 'stone', important: true },
  96: { name: 'Thunderstone', category: 'stone', important: true },
  97: { name: 'Water Stone', category: 'stone', important: true },
  98: { name: 'Leaf Stone', category: 'stone', important: true },
  111: { name: 'Star Piece', category: 'other', important: true },
  112: { name: 'Nugget', category: 'other', important: true },
  113: { name: 'Heart Scale', category: 'other', important: true },
  179: { name: 'BrightPowder', category: 'held', important: true },
  180: { name: 'White Herb', category: 'held', important: false },
  181: { name: 'Macho Brace', category: 'held', important: true },
  182: { name: 'Exp. Share', category: 'held', important: true },
  183: { name: 'Quick Claw', category: 'held', important: true },
  184: { name: 'Soothe Bell', category: 'held', important: true },
  186: { name: 'Choice Band', category: 'held', important: true },
  187: { name: "King's Rock", category: 'held', important: true },
  189: { name: 'Amulet Coin', category: 'held', important: true },
  191: { name: 'Soul Dew', category: 'held', important: true },
  197: { name: 'Lucky Egg', category: 'held', important: true },
  198: { name: 'Scope Lens', category: 'held', important: true },
  199: { name: 'Metal Coat', category: 'held', important: true },
  200: { name: 'Leftovers', category: 'held', important: true },
  201: { name: 'Dragon Scale', category: 'held', important: true },
  218: { name: 'Up-Grade', category: 'held', important: true },
  219: { name: 'Shell Bell', category: 'held', important: true },
  259: { name: 'Mach Bike', category: 'key', important: true },
  260: { name: 'Coin Case', category: 'key', important: true },
  261: { name: 'Itemfinder', category: 'key', important: true },
  262: { name: 'Old Rod', category: 'key', important: true },
  263: { name: 'Good Rod', category: 'key', important: true },
  264: { name: 'Super Rod', category: 'key', important: true },
  265: { name: 'S.S. Ticket', category: 'key', important: true },
  266: { name: 'Contest Pass', category: 'key', important: true },
  268: { name: 'Wailmer Pail', category: 'key', important: true },
  269: { name: 'Devon Goods', category: 'key', important: true },
  270: { name: 'Soot Sack', category: 'key', important: true },
  271: { name: 'Basement Key', category: 'key', important: true },
  272: { name: 'Acro Bike', category: 'key', important: true },
  273: { name: 'Pokeblock Case', category: 'key', important: true },
  274: { name: 'Letter', category: 'key', important: true },
  275: { name: 'Eon Ticket', category: 'key', important: true },
  276: { name: 'Red Orb', category: 'key', important: true },
  277: { name: 'Blue Orb', category: 'key', important: true },
  278: { name: 'Scanner', category: 'key', important: true },
  279: { name: 'Go-Goggles', category: 'key', important: true },
  280: { name: 'Meteorite', category: 'key', important: true },
  281: { name: 'Rm. 1 Key', category: 'key', important: true },
  282: { name: 'Rm. 2 Key', category: 'key', important: true },
  283: { name: 'Rm. 4 Key', category: 'key', important: true },
  284: { name: 'Rm. 6 Key', category: 'key', important: true },
  285: { name: 'Storage Key', category: 'key', important: true },
  286: { name: 'Root Fossil', category: 'fossil', important: true },
  287: { name: 'Claw Fossil', category: 'fossil', important: true },
  288: { name: 'Devon Scope', category: 'key', important: true },
  349: { name: "Oak's Parcel", category: 'key', important: true },
  350: { name: 'Poke Flute', category: 'key', important: true },
  351: { name: 'Secret Key', category: 'key', important: true },
  352: { name: 'Bike Voucher', category: 'key', important: true },
  353: { name: 'Gold Teeth', category: 'key', important: true },
  354: { name: 'Old Amber', category: 'fossil', important: true },
  355: { name: 'Card Key', category: 'key', important: true },
  356: { name: 'Lift Key', category: 'key', important: true },
  357: { name: 'Helix Fossil', category: 'fossil', important: true },
  358: { name: 'Dome Fossil', category: 'fossil', important: true },
  359: { name: 'Silph Scope', category: 'key', important: true },
  360: { name: 'Bicycle', category: 'key', important: true },
  361: { name: 'Town Map', category: 'key', important: false },
  362: { name: 'Vs. Seeker', category: 'key', important: true },
  363: { name: 'Fame Checker', category: 'key', important: false },
  364: { name: 'TM Case', category: 'key', important: false },
  365: { name: 'Berry Pouch', category: 'key', important: false },
  366: { name: 'Teachy TV', category: 'key', important: false },
  367: { name: 'Tri-Pass', category: 'key', important: true },
  368: { name: 'Rainbow Pass', category: 'key', important: true },
  369: { name: 'Tea', category: 'key', important: true },
  370: { name: 'MysticTicket', category: 'key', important: true },
  371: { name: 'AuroraTicket', category: 'key', important: true },
  373: { name: 'Ruby', category: 'key', important: true },
  374: { name: 'Sapphire', category: 'key', important: true },
  375: { name: 'Magma Emblem', category: 'key', important: true },
  376: { name: 'Old Sea Map', category: 'key', important: true }
};

for (let i = 0; i < TM_NAMES.length; i++) {
  NAMED_ITEMS[289 + i] = { name: TM_NAMES[i], category: 'tm', important: true };
}
for (let i = 0; i < HM_NAMES.length; i++) {
  NAMED_ITEMS[339 + i] = { name: HM_NAMES[i], category: 'hm', important: true };
}

export function getItemInfo(itemId) {
  const id = Number(itemId);
  if (!Number.isInteger(id) || id <= 0) {
    return { id: 0, name: 'Item Desconhecido', category: 'other', important: false };
  }
  if (NAMED_ITEMS[id]) {
    return { id, ...NAMED_ITEMS[id] };
  }
  if (id >= 133 && id <= 175) {
    return { id, name: `Berry #${id - 132}`, category: 'berry', important: id >= 168 };
  }
  if (id >= 179 && id <= 225) {
    return { id, name: `Item Equipável #${id}`, category: 'held', important: true };
  }
  return { id, name: `Item #${id}`, category: 'other', important: false };
}

export function diffBagInventories(prevCounts, nextCounts, notifyAllItems = false) {
  const events = [];
  for (const [idStr, newQty] of nextCounts.entries()) {
    const id = Number(idStr);
    const oldQty = prevCounts.get(id) || 0;
    const gained = newQty - oldQty;
    if (gained <= 0) continue;

    const info = getItemInfo(id);
    if (!notifyAllItems && !info.important) continue;

    events.push({
      itemId: id,
      itemName: info.name,
      category: info.category,
      important: info.important,
      quantity: gained
    });
  }
  return events;
}
