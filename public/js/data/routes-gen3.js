// Banco de rotas disponíveis (Met Location IDs oficiais da 3ª Geração)
// e tabela de codificação de caracteres proprietária do GBA (FireRed/LeafGreen & Emerald)

export const KANTO_ROUTES = [
  { id: 88, name: 'Pallet Town', category: 'Cidade / Pesca' },
  { id: 101, name: 'Route 1', category: 'Rota' },
  { id: 89, name: 'Viridian City', category: 'Cidade / Pesca' },
  { id: 122, name: 'Route 22', category: 'Rota' },
  { id: 102, name: 'Route 2', category: 'Rota' },
  { id: 131, name: 'Viridian Forest', category: 'Floresta' },
  { id: 103, name: 'Route 3', category: 'Rota' },
  { id: 132, name: 'Mt. Moon', category: 'Caverna' },
  { id: 104, name: 'Route 4', category: 'Rota' },
  { id: 91, name: 'Cerulean City', category: 'Cidade / Pesca' },
  { id: 124, name: 'Route 24', category: 'Rota' },
  { id: 125, name: 'Route 25', category: 'Rota' },
  { id: 105, name: 'Route 5', category: 'Rota' },
  { id: 106, name: 'Route 6', category: 'Rota' },
  { id: 94, name: 'Vermilion City', category: 'Cidade / Pesca' },
  { id: 111, name: 'Route 11', category: 'Rota' },
  { id: 134, name: "Diglett's Cave", category: 'Caverna' },
  { id: 109, name: 'Route 9', category: 'Rota' },
  { id: 110, name: 'Route 10', category: 'Rota' },
  { id: 136, name: 'Rock Tunnel', category: 'Caverna' },
  { id: 108, name: 'Route 8', category: 'Rota' },
  { id: 107, name: 'Route 7', category: 'Rota' },
  { id: 93, name: 'Celadon City', category: 'Cidade / Prêmio' },
  { id: 141, name: 'Pokémon Tower', category: 'Torre' },
  { id: 112, name: 'Route 12', category: 'Rota' },
  { id: 113, name: 'Route 13', category: 'Rota' },
  { id: 114, name: 'Route 14', category: 'Rota' },
  { id: 115, name: 'Route 15', category: 'Rota' },
  { id: 116, name: 'Route 16', category: 'Rota' },
  { id: 117, name: 'Route 17 (Cycling Road)', category: 'Rota' },
  { id: 118, name: 'Route 18', category: 'Rota' },
  { id: 96, name: 'Fuchsia City', category: 'Cidade / Pesca' },
  { id: 135, name: 'Safari Zone', category: 'Especial' },
  { id: 142, name: 'Seafoam Islands', category: 'Caverna' },
  { id: 119, name: 'Route 19', category: 'Água' },
  { id: 120, name: 'Route 20', category: 'Água' },
  { id: 97, name: 'Cinnabar Island', category: 'Ilha / Fóssil' },
  { id: 143, name: 'Pokémon Mansion', category: 'Ruína' },
  { id: 121, name: 'Route 21', category: 'Água' },
  { id: 140, name: 'Power Plant', category: 'Especial' },
  { id: 123, name: 'Route 23', category: 'Rota' },
  { id: 133, name: 'Victory Road', category: 'Caverna' }
];

export const HOENN_ROUTES = [
  { id: 0, name: 'Littleroot Town', category: 'Inicial' },
  { id: 16, name: 'Route 101', category: 'Rota' },
  { id: 18, name: 'Route 103', category: 'Rota' },
  { id: 17, name: 'Route 102', category: 'Rota' },
  { id: 3, name: 'Petalburg City', category: 'Cidade / Pesca' },
  { id: 19, name: 'Route 104', category: 'Rota' },
  { id: 25, name: 'Petalburg Woods', category: 'Floresta' },
  { id: 31, name: 'Route 116', category: 'Rota' },
  { id: 26, name: 'Rusturf Tunnel', category: 'Caverna' },
  { id: 8, name: 'Dewford Town', category: 'Cidade / Pesca' },
  { id: 55, name: 'Granite Cave', category: 'Caverna' },
  { id: 21, name: 'Route 106', category: 'Água' },
  { id: 24, name: 'Route 109', category: 'Praia' },
  { id: 4, name: 'Slateport City', category: 'Cidade / Pesca' },
  { id: 32, name: 'Route 117', category: 'Rota' },
  { id: 27, name: 'Route 111 (Deserto)', category: 'Rota' },
  { id: 28, name: 'Route 112', category: 'Rota' },
  { id: 56, name: 'Fiery Path', category: 'Caverna' },
  { id: 29, name: 'Route 113', category: 'Rota' },
  { id: 30, name: 'Route 114', category: 'Rota' },
  { id: 57, name: 'Meteor Falls', category: 'Caverna' },
  { id: 58, name: 'Jagged Pass', category: 'Montanha' },
  { id: 33, name: 'Route 118', category: 'Rota' },
  { id: 34, name: 'Route 119', category: 'Rota' },
  { id: 35, name: 'Route 120', category: 'Rota' },
  { id: 36, name: 'Route 121', category: 'Rota' },
  { id: 62, name: 'Safari Zone (Hoenn)', category: 'Especial' },
  { id: 60, name: 'Mt. Pyre', category: 'Montanha' },
  { id: 38, name: 'Route 123', category: 'Rota' },
  { id: 40, name: 'Route 125', category: 'Água' },
  { id: 61, name: 'Shoal Cave', category: 'Caverna' },
  { id: 42, name: 'Route 127', category: 'Água' },
  { id: 43, name: 'Route 128', category: 'Água' },
  { id: 68, name: 'Victory Road (Hoenn)', category: 'Caverna' }
];

export const SPECIES_NAMES = {
  1: 'Bulbasaur', 2: 'Ivysaur', 3: 'Venusaur',
  4: 'Charmander', 5: 'Charmeleon', 6: 'Charizard',
  7: 'Squirtle', 8: 'Wartortle', 9: 'Blastoise',
  10: 'Caterpie', 11: 'Metapod', 12: 'Butterfree',
  13: 'Weedle', 14: 'Kakuna', 15: 'Beedrill',
  16: 'Pidgey', 17: 'Pidgeotto', 18: 'Pidgeot',
  19: 'Rattata', 20: 'Raticate',
  21: 'Spearow', 22: 'Fearow',
  23: 'Ekans', 24: 'Arbok',
  25: 'Pikachu', 26: 'Raichu',
  27: 'Sandshrew', 28: 'Sandslash',
  32: 'Nidoran♂', 33: 'Nidorino', 34: 'Nidoking',
  41: 'Zubat', 42: 'Golbat',
  43: 'Oddish', 44: 'Gloom', 45: 'Vileplume',
  54: 'Psyduck', 55: 'Golduck',
  56: 'Mankey', 57: 'Primeape',
  58: 'Growlithe', 59: 'Arcanine',
  63: 'Abra', 64: 'Kadabra', 65: 'Alakazam',
  66: 'Machop', 67: 'Machoke', 68: 'Machamp',
  74: 'Geodude', 75: 'Graveler', 76: 'Golem',
  92: 'Gastly', 93: 'Haunter', 94: 'Gengar',
  129: 'Magikarp', 130: 'Gyarados',
  131: 'Lapras', 133: 'Eevee', 143: 'Snorlax',
  277: 'Treecko', 278: 'Grovyle', 279: 'Sceptile',
  280: 'Torchic', 281: 'Combusken', 282: 'Blaziken',
  283: 'Mudkip', 284: 'Marshtomp', 285: 'Swampert',
  286: 'Poochyena', 287: 'Mightyena',
  288: 'Zigzagoon', 289: 'Linoone',
  293: 'Ralts', 294: 'Kirlia', 295: 'Gardevoir',
  304: 'Taillow', 305: 'Swellow',
  309: 'Wingull', 310: 'Pelipper',
  319: 'Aron', 320: 'Lairon', 321: 'Aggron',
  335: 'Electrike', 336: 'Manectric'
};

export function getRoutesForGame(gameVersion) {
  return gameVersion === 'emerald' ? HOENN_ROUTES : KANTO_ROUTES;
}

export function getSpeciesName(speciesId) {
  return SPECIES_NAMES[speciesId] || `Pokémon #${speciesId}`;
}

const GBA_CHAR_MAP = {
  0x00: ' ',
  0xA1: '0', 0xA2: '1', 0xA3: '2', 0xA4: '3', 0xA5: '4',
  0xA6: '5', 0xA7: '6', 0xA8: '7', 0xA9: '8', 0xAA: '9',
  0xAB: '!', 0xAC: '?', 0xAD: '.', 0xAE: '-',
  0xB8: ',', 0xBA: '/',
  0xBB: 'A', 0xBC: 'B', 0xBD: 'C', 0xBE: 'D', 0xBF: 'E',
  0xC0: 'F', 0xC1: 'G', 0xC2: 'H', 0xC3: 'I', 0xC4: 'J',
  0xC5: 'K', 0xC6: 'L', 0xC7: 'M', 0xC8: 'N', 0xC9: 'O',
  0xCA: 'P', 0xCB: 'Q', 0xCC: 'R', 0xCD: 'S', 0xCE: 'T',
  0xCF: 'U', 0xD0: 'V', 0xD1: 'W', 0xD2: 'X', 0xD3: 'Y',
  0xD4: 'Z',
  0xD5: 'a', 0xD6: 'b', 0xD7: 'c', 0xD8: 'd', 0xD9: 'e',
  0xDA: 'f', 0xDB: 'g', 0xDC: 'h', 0xDD: 'i', 0xDE: 'j',
  0xDF: 'k', 0xE0: 'l', 0xE1: 'm', 0xE2: 'n', 0xE3: 'o',
  0xE4: 'p', 0xE5: 'q', 0xE6: 'r', 0xE7: 's', 0xE8: 't',
  0xE9: 'u', 0xEA: 'v', 0xEB: 'w', 0xEC: 'x', 0xED: 'y',
  0xEE: 'z'
};

const REVERSE_GBA_CHAR_MAP = Object.fromEntries(
  Object.entries(GBA_CHAR_MAP).map(([hex, ch]) => [ch, Number(hex)])
);

export function decodeGbaString(bytes) {
  let out = '';
  for (let i = 0; i < bytes.length; i++) {
    const b = bytes[i];
    if (b === 0xFF) break;
    out += GBA_CHAR_MAP[b] ?? '?';
  }
  return out.trim();
}

export function encodeGbaString(str, maxLength = 10) {
  const buf = new Uint8Array(maxLength);
  buf.fill(0xFF);
  const clean = String(str || '').slice(0, maxLength);
  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i];
    buf[i] = REVERSE_GBA_CHAR_MAP[ch] ?? 0xAE;
  }
  return buf;
}
