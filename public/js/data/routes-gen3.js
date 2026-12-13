// Banco completo de rotas oficiais (Met Location IDs da 3ª Geração — Hoenn & Kanto),
// tabela completa das 386 espécies da 3ª Geração e codificação de texto proprietária do GBA.

export const HOENN_ROUTES = [
  { id: 0, name: 'Littleroot Town', category: 'Inicial' },
  { id: 16, name: 'Route 101', category: 'Rota' },
  { id: 1, name: 'Oldale Town', category: 'Cidade' },
  { id: 18, name: 'Route 103', category: 'Rota' },
  { id: 17, name: 'Route 102', category: 'Rota' },
  { id: 7, name: 'Petalburg City', category: 'Cidade / Pesca' },
  { id: 19, name: 'Route 104', category: 'Rota' },
  { id: 59, name: 'Petalburg Woods', category: 'Floresta' },
  { id: 10, name: 'Rustboro City', category: 'Cidade' },
  { id: 31, name: 'Route 116', category: 'Rota' },
  { id: 60, name: 'Rusturf Tunnel', category: 'Caverna' },
  { id: 2, name: 'Dewford Town', category: 'Cidade / Pesca' },
  { id: 55, name: 'Granite Cave', category: 'Caverna' },
  { id: 20, name: 'Route 105', category: 'Água' },
  { id: 21, name: 'Route 106', category: 'Água' },
  { id: 22, name: 'Route 107', category: 'Água' },
  { id: 23, name: 'Route 108', category: 'Água' },
  { id: 61, name: 'Abandoned Ship', category: 'Especial' },
  { id: 24, name: 'Route 109', category: 'Praia / Água' },
  { id: 8, name: 'Slateport City', category: 'Cidade / Pesca' },
  { id: 25, name: 'Route 110', category: 'Rota' },
  { id: 62, name: 'New Mauville', category: 'Especial' },
  { id: 9, name: 'Mauville City', category: 'Cidade' },
  { id: 32, name: 'Route 117', category: 'Rota' },
  { id: 5, name: 'Verdanturf Town', category: 'Cidade' },
  { id: 26, name: 'Route 111 (Deserto)', category: 'Rota' },
  { id: 82, name: 'Desert Ruins', category: 'Caverna' },
  { id: 27, name: 'Route 112', category: 'Rota' },
  { id: 74, name: 'Fiery Path', category: 'Caverna' },
  { id: 56, name: 'Mt. Chimney', category: 'Montanha' },
  { id: 76, name: 'Jagged Pass', category: 'Montanha' },
  { id: 3, name: 'Lavaridge Town', category: 'Cidade / Ovo' },
  { id: 28, name: 'Route 113', category: 'Rota' },
  { id: 4, name: 'Fallarbor Town', category: 'Cidade' },
  { id: 29, name: 'Route 114', category: 'Rota' },
  { id: 63, name: 'Meteor Falls', category: 'Caverna' },
  { id: 30, name: 'Route 115', category: 'Rota' },
  { id: 33, name: 'Route 118', category: 'Rota' },
  { id: 34, name: 'Route 119', category: 'Rota' },
  { id: 11, name: 'Fortree City', category: 'Cidade' },
  { id: 35, name: 'Route 120', category: 'Rota' },
  { id: 80, name: 'Scorched Slab', category: 'Caverna' },
  { id: 36, name: 'Route 121', category: 'Rota' },
  { id: 57, name: 'Safari Zone (Hoenn)', category: 'Especial' },
  { id: 37, name: 'Route 122', category: 'Água' },
  { id: 65, name: 'Mt. Pyre', category: 'Montanha' },
  { id: 38, name: 'Route 123', category: 'Rota' },
  { id: 12, name: 'Lilycove City', category: 'Cidade / Pesca' },
  { id: 66, name: 'Team Magma / Aqua Hideout', category: 'Base' },
  { id: 39, name: 'Route 124', category: 'Água' },
  { id: 50, name: 'Underwater (Route 124)', category: 'Subaquático' },
  { id: 13, name: 'Mossdeep City', category: 'Cidade / Pesca' },
  { id: 40, name: 'Route 125', category: 'Água' },
  { id: 67, name: 'Shoal Cave', category: 'Caverna' },
  { id: 41, name: 'Route 126', category: 'Água' },
  { id: 51, name: 'Underwater (Route 126)', category: 'Subaquático' },
  { id: 14, name: 'Sootopolis City', category: 'Cidade / Pesca' },
  { id: 72, name: 'Cave of Origin', category: 'Caverna' },
  { id: 42, name: 'Route 127', category: 'Água' },
  { id: 43, name: 'Route 128', category: 'Água' },
  { id: 68, name: 'Seafloor Cavern', category: 'Caverna' },
  { id: 44, name: 'Route 129', category: 'Água' },
  { id: 45, name: 'Route 130', category: 'Água' },
  { id: 71, name: 'Mirage Island', category: 'Especial' },
  { id: 46, name: 'Route 131', category: 'Água' },
  { id: 85, name: 'Sky Pillar', category: 'Torre' },
  { id: 6, name: 'Pacifidlog Town', category: 'Cidade / Pesca' },
  { id: 47, name: 'Route 132', category: 'Água' },
  { id: 48, name: 'Route 133', category: 'Água' },
  { id: 49, name: 'Route 134', category: 'Água' },
  { id: 78, name: 'Sealed Chamber', category: 'Caverna' },
  { id: 15, name: 'Ever Grande City', category: 'Cidade / Pesca' },
  { id: 70, name: 'Victory Road (Hoenn)', category: 'Caverna' },
  { id: 58, name: 'Battle Frontier', category: 'Especial' }
];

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

const GEN1_2_LIST = [
  'Bulbasaur','Ivysaur','Venusaur','Charmander','Charmeleon','Charizard','Squirtle','Wartortle','Blastoise',
  'Caterpie','Metapod','Butterfree','Weedle','Kakuna','Beedrill','Pidgey','Pidgeotto','Pidgeot',
  'Rattata','Raticate','Spearow','Fearow','Ekans','Arbok','Pikachu','Raichu','Sandshrew','Sandslash',
  'Nidoran♀','Nidorina','Nidoqueen','Nidoran♂','Nidorino','Nidoking','Clefairy','Clefable','Vulpix','Ninetales',
  'Jigglypuff','Wigglytuff','Zubat','Golbat','Oddish','Gloom','Vileplume','Paras','Parasect','Venonat','Venomoth',
  'Diglett','Dugtrio','Meowth','Persian','Psyduck','Golduck','Mankey','Primeape','Growlithe','Arcanine',
  'Poliwag','Poliwhirl','Poliwrath','Abra','Kadabra','Alakazam','Machop','Machoke','Machamp',
  'Bellsprout','Weepinbell','Victreebel','Tentacool','Tentacruel','Geodude','Graveler','Golem',
  'Ponyta','Rapidash','Slowpoke','Slowbro','Magnemite','Magneton',"Farfetch'd",'Doduo','Dodrio',
  'Seel','Dewgong','Grimer','Muk','Shellder','Cloyster','Gastly','Haunter','Gengar','Onix',
  'Drowzee','Hypno','Krabby','Kingler','Voltorb','Electrode','Exeggcute','Exeggutor','Cubone','Marowak',
  'Hitmonlee','Hitmonchan','Lickitung','Koffing','Weezing','Rhyhorn','Rhydon','Chansey','Tangela','Kangaskhan',
  'Horsea','Seadra','Goldeen','Seaking','Staryu','Starmie','Mr. Mime','Scyther','Jynx','Electabuzz','Magmar',
  'Pinsir','Tauros','Magikarp','Gyarados','Lapras','Ditto','Eevee','Vaporeon','Jolteon','Flareon',
  'Porygon','Omanyte','Omastar','Kabuto','Kabutops','Aerodactyl','Snorlax','Articuno','Zapdos','Moltres',
  'Dratini','Dragonair','Dragonite','Mewtwo','Mew',
  'Chikorita','Bayleef','Meganium','Cyndaquil','Quilava','Typhlosion','Totodile','Croconaw','Feraligatr',
  'Sentret','Furret','Hoothoot','Noctowl','Ledyba','Ledian','Spinarak','Ariados','Crobat',
  'Chinchou','Lanturn','Pichu','Cleffa','Igglybuff','Togepi','Togetic','Natu','Xatu',
  'Mareep','Flaaffy','Ampharos','Bellossom','Marill','Azumarill','Sudowoodo','Politoed',
  'Hoppip','Skiploom','Jumpluff','Aipom','Sunkern','Sunflora','Yanma','Wooper','Quagsire',
  'Espeon','Umbreon','Murkrow','Slowking','Misdreavus','Unown','Wobbuffet','Girafarig',
  'Pineco','Forretress','Dunsparce','Gligar','Steelix','Snubbull','Granbull','Qwilfish',
  'Scizor','Shuckle','Heracross','Sneasel','Teddiursa','Ursaring','Slugma','Magcargo',
  'Swinub','Piloswine','Corsola','Remoraid','Octillery','Delibird','Mantine','Skarmory',
  'Houndour','Houndoom','Kingdra','Phanpy','Donphan','Porygon2','Stantler','Smeargle',
  'Tyrogue','Hitmontop','Smoochum','Elekid','Magby','Miltank','Blissey','Raikou','Entei','Suicune',
  'Larvitar','Pupitar','Tyranitar','Lugia','Ho-Oh','Celebi'
];

// IDs internos 277..411 na Gen 3 (após os 25 slots vazios 252..276)
const GEN3_INTERNAL_LIST = [
  'Treecko','Grovyle','Sceptile','Torchic','Combusken','Blaziken','Mudkip','Marshtomp','Swampert',
  'Poochyena','Mightyena','Zigzagoon','Linoone','Wurmple','Silcoon','Beautifly','Cascoon','Dustox',
  'Lotad','Lombre','Ludicolo','Seedot','Nuzleaf','Shiftry','Nincada','Ninjask','Shedinja',
  'Taillow','Swellow','Shroomish','Breloom','Spinda','Wingull','Pelipper','Surskit','Masquerain',
  'Wailmer','Wailord','Skitty','Delcatty','Kecleon','Baltoy','Claydol','Nosepass','Torkoal',
  'Sableye','Barboach','Whiscash','Luvdisc','Corphish','Crawdaunt','Feebas','Milotic',
  'Carvanha','Sharpedo','Trapinch','Vibrava','Flygon','Makuhita','Hariyama','Electrike','Manectric',
  'Numel','Camerupt','Spheal','Sealeo','Walrein','Cacnea','Cacturne','Snorunt','Glalie',
  'Lunatone','Solrock','Azurill','Spoink','Grumpig','Plusle','Minun','Mawile','Meditite','Medicham',
  'Swablu','Altaria','Wynaut','Duskull','Dusclops','Roselia','Slakoth','Vigoroth','Slaking',
  'Gulpin','Swalot','Tropius','Whismur','Loudred','Exploud','Clamperl','Huntail','Gorebyss',
  'Absol','Shuppet','Banette','Seviper','Zangoose','Relicanth','Aron','Lairon','Aggron',
  'Castform','Volbeat','Illumise','Lileep','Cradily','Anorith','Armaldo','Ralts','Kirlia','Gardevoir',
  'Bagon','Shelgon','Salamence','Beldum','Metang','Metagross','Regirock','Regice','Registeel',
  'Kyogre','Groudon','Rayquaza','Latias','Latios','Jirachi','Deoxys','Chimecho'
];

export const SPECIES_NAMES = {};
GEN1_2_LIST.forEach((name, idx) => {
  SPECIES_NAMES[idx + 1] = name;
});
GEN3_INTERNAL_LIST.forEach((name, idx) => {
  SPECIES_NAMES[277 + idx] = name;
});

export function getRoutesForGame(gameVersion) {
  return gameVersion === 'firered' ? KANTO_ROUTES : HOENN_ROUTES;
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
