// Banco completo de rotas oficiais (Met Location IDs da 3ª Geração — Hoenn & Kanto),
// tabela completa das 386 espécies da 3ª Geração e codificação de texto proprietária do GBA.

export const HOENN_ROUTES = [
  { id: 0, name: 'Littleroot Town', category: 'Cidade', encounters: [] },
  { id: 16, name: 'Route 101', category: 'Rota / Inicial', encounters: [261, 263, 265], starters: [252, 255, 258] },
  { id: 1, name: 'Oldale Town', category: 'Cidade', encounters: [261, 263] },
  { id: 18, name: 'Route 103', category: 'Rota', encounters: [261, 263, 278, 276] },
  { id: 17, name: 'Route 102', category: 'Rota', encounters: [261, 263, 265, 280] },
  { id: 7, name: 'Petalburg City', category: 'Cidade / Pesca', encounters: [129, 118] },
  { id: 19, name: 'Route 104', category: 'Rota', encounters: [261, 263, 265, 276] },
  { id: 59, name: 'Petalburg Woods', category: 'Floresta', encounters: [265, 268, 273, 285, 287] },
  { id: 10, name: 'Rustboro City', category: 'Cidade', encounters: [] },
  { id: 31, name: 'Route 116', category: 'Rota', encounters: [261, 263, 276, 290, 293, 304] },
  { id: 60, name: 'Rusturf Tunnel', category: 'Caverna', encounters: [293, 304] },
  { id: 2, name: 'Dewford Town', category: 'Cidade / Pesca', encounters: [129] },
  { id: 55, name: 'Granite Cave', category: 'Caverna', encounters: [41, 74, 293, 304] },
  { id: 20, name: 'Route 105', category: 'Água', encounters: [72, 129, 318, 320] },
  { id: 21, name: 'Route 106', category: 'Água', encounters: [72, 129, 318, 320] },
  { id: 22, name: 'Route 107', category: 'Água', encounters: [72, 129, 318, 320] },
  { id: 23, name: 'Route 108', category: 'Água', encounters: [72, 129, 318, 320] },
  { id: 61, name: 'Abandoned Ship', category: 'Especial', encounters: [72, 129, 320] },
  { id: 24, name: 'Route 109', category: 'Praia / Água', encounters: [72, 129, 318, 320] },
  { id: 8, name: 'Slateport City', category: 'Cidade / Pesca', encounters: [129] },
  { id: 25, name: 'Route 110', category: 'Rota', encounters: [261, 263, 309, 311, 325] },
  { id: 62, name: 'New Mauville', category: 'Especial', encounters: [81, 100] },
  { id: 9, name: 'Mauville City', category: 'Cidade', encounters: [] },
  { id: 32, name: 'Route 117', category: 'Rota', encounters: [263, 270, 280, 313] },
  { id: 5, name: 'Verdanturf Town', category: 'Cidade', encounters: [] },
  { id: 26, name: 'Route 111 (Deserto)', category: 'Rota', encounters: [328, 343, 324] },
  { id: 82, name: 'Desert Ruins', category: 'Caverna', encounters: [343, 377] },
  { id: 27, name: 'Route 112', category: 'Rota', encounters: [322, 324] },
  { id: 74, name: 'Fiery Path', category: 'Caverna', encounters: [81, 218, 322, 324] },
  { id: 56, name: 'Mt. Chimney', category: 'Montanha', encounters: [322, 324] },
  { id: 76, name: 'Jagged Pass', category: 'Montanha', encounters: [322, 324, 335] },
  { id: 3, name: 'Lavaridge Town', category: 'Cidade / Ovo', encounters: [] },
  { id: 28, name: 'Route 113', category: 'Rota', encounters: [218, 322, 327] },
  { id: 4, name: 'Fallarbor Town', category: 'Cidade', encounters: [] },
  { id: 29, name: 'Route 114', category: 'Rota', encounters: [327, 335, 337, 338] },
  { id: 63, name: 'Meteor Falls', category: 'Caverna', encounters: [41, 337, 371] },
  { id: 30, name: 'Route 115', category: 'Rota', encounters: [263, 276, 280, 335] },
  { id: 33, name: 'Route 118', category: 'Rota', encounters: [261, 262, 309, 311, 357] },
  { id: 34, name: 'Route 119', category: 'Rota', encounters: [262, 309, 311, 346, 357] },
  { id: 11, name: 'Fortree City', category: 'Cidade', encounters: [] },
  { id: 35, name: 'Route 120', category: 'Rota', encounters: [262, 309, 311, 346, 352] },
  { id: 80, name: 'Scorched Slab', category: 'Caverna', encounters: [355] },
  { id: 36, name: 'Route 121', category: 'Rota', encounters: [262, 353, 355, 357] },
  { id: 57, name: 'Safari Zone (Hoenn)', category: 'Especial', encounters: [274, 337, 357, 359] },
  { id: 37, name: 'Route 122', category: 'Água', encounters: [72, 129, 355] },
  { id: 65, name: 'Mt. Pyre', category: 'Montanha', encounters: [355, 356] },
  { id: 38, name: 'Route 123', category: 'Rota', encounters: [262, 353, 355, 357] },
  { id: 12, name: 'Lilycove City', category: 'Cidade / Pesca', encounters: [129] },
  { id: 66, name: 'Team Magma / Aqua Hideout', category: 'Base', encounters: [] },
  { id: 39, name: 'Route 124', category: 'Água', encounters: [72, 129, 318, 320, 366] },
  { id: 50, name: 'Underwater (Route 124)', category: 'Subaquático', encounters: [370] },
  { id: 13, name: 'Mossdeep City', category: 'Cidade / Pesca', encounters: [129] },
  { id: 40, name: 'Route 125', category: 'Água', encounters: [72, 129, 318, 320, 363] },
  { id: 67, name: 'Shoal Cave', category: 'Caverna', encounters: [41, 363, 364] },
  { id: 41, name: 'Route 126', category: 'Água', encounters: [72, 129, 318, 320] },
  { id: 51, name: 'Underwater (Route 126)', category: 'Subaquático', encounters: [370] },
  { id: 14, name: 'Sootopolis City', category: 'Cidade / Pesca', encounters: [129] },
  { id: 72, name: 'Cave of Origin', category: 'Caverna', encounters: [] },
  { id: 42, name: 'Route 127', category: 'Água', encounters: [72, 129, 318, 320] },
  { id: 43, name: 'Route 128', category: 'Água', encounters: [72, 129, 318, 320] },
  { id: 68, name: 'Seafloor Cavern', category: 'Caverna', encounters: [] },
  { id: 44, name: 'Route 129', category: 'Água', encounters: [72, 129, 318, 320, 321] },
  { id: 45, name: 'Route 130', category: 'Água', encounters: [72, 129, 318, 320, 321, 349] },
  { id: 71, name: 'Mirage Island', category: 'Especial', encounters: [360] },
  { id: 46, name: 'Route 131', category: 'Água', encounters: [72, 129, 318, 320, 321] },
  { id: 85, name: 'Sky Pillar', category: 'Torre', encounters: [337, 372, 384] },
  { id: 6, name: 'Pacifidlog Town', category: 'Cidade / Pesca', encounters: [129] },
  { id: 47, name: 'Route 132', category: 'Água', encounters: [72, 129, 318, 320, 321] },
  { id: 48, name: 'Route 133', category: 'Água', encounters: [72, 129, 318, 320, 321] },
  { id: 49, name: 'Route 134', category: 'Água', encounters: [72, 129, 318, 320, 321] },
  { id: 78, name: 'Sealed Chamber', category: 'Caverna', encounters: [] },
  { id: 15, name: 'Ever Grande City', category: 'Cidade / Pesca', encounters: [129, 318] },
  { id: 70, name: 'Victory Road (Hoenn)', category: 'Caverna', encounters: [41, 293, 304, 371] },
  { id: 58, name: 'Battle Frontier', category: 'Especial', encounters: [] }
];

export const KANTO_ROUTES = [
  { id: 88, name: 'Pallet Town', category: 'Cidade / Pesca', encounters: [1, 4, 7] },
  { id: 101, name: 'Route 1', category: 'Rota', encounters: [16, 19] },
  { id: 89, name: 'Viridian City', category: 'Cidade / Pesca', encounters: [16, 19, 25] },
  { id: 122, name: 'Route 22', category: 'Rota', encounters: [19, 21, 29] },
  { id: 102, name: 'Route 2', category: 'Rota', encounters: [10, 13, 16, 19] },
  { id: 131, name: 'Viridian Forest', category: 'Floresta', encounters: [10, 13, 25] },
  { id: 103, name: 'Route 3', category: 'Rota', encounters: [19, 21, 35, 39] },
  { id: 132, name: 'Mt. Moon', category: 'Caverna', encounters: [41, 46] },
  { id: 104, name: 'Route 4', category: 'Rota', encounters: [19, 21, 35] },
  { id: 91, name: 'Cerulean City', category: 'Cidade / Pesca', encounters: [129, 54] },
  { id: 124, name: 'Route 24', category: 'Rota', encounters: [10, 13, 16, 19, 43] },
  { id: 125, name: 'Route 25', category: 'Rota', encounters: [10, 13, 16, 19, 43] },
  { id: 105, name: 'Route 5', category: 'Rota', encounters: [13, 16, 39, 43] },
  { id: 106, name: 'Route 6', category: 'Rota', encounters: [10, 13, 43, 54] },
  { id: 94, name: 'Vermilion City', category: 'Cidade / Pesca', encounters: [129, 72] },
  { id: 111, name: 'Route 11', category: 'Rota', encounters: [19, 21, 96, 100] },
  { id: 134, name: "Diglett's Cave", category: 'Caverna', encounters: [50] },
  { id: 109, name: 'Route 9', category: 'Rota', encounters: [19, 21, 23, 69] },
  { id: 110, name: 'Route 10', category: 'Rota', encounters: [19, 21, 81, 100] },
  { id: 136, name: 'Rock Tunnel', category: 'Caverna', encounters: [41, 56, 74] },
  { id: 108, name: 'Route 8', category: 'Rota', encounters: [16, 37, 52] },
  { id: 107, name: 'Route 7', category: 'Rota', encounters: [16, 37, 52] },
  { id: 93, name: 'Celadon City', category: 'Cidade / Prêmio', encounters: [] },
  { id: 141, name: 'Pokémon Tower', category: 'Torre', encounters: [92, 104] },
  { id: 112, name: 'Route 12', category: 'Rota', encounters: [43, 72, 79, 129] },
  { id: 113, name: 'Route 13', category: 'Rota', encounters: [43, 79, 96, 129] },
  { id: 114, name: 'Route 14', category: 'Rota', encounters: [43, 79, 96] },
  { id: 115, name: 'Route 15', category: 'Rota', encounters: [43, 79, 96] },
  { id: 116, name: 'Route 16', category: 'Rota', encounters: [19, 21, 84] },
  { id: 117, name: 'Route 17 (Cycling Road)', category: 'Rota', encounters: [19, 21, 84] },
  { id: 118, name: 'Route 18', category: 'Rota', encounters: [19, 21, 84] },
  { id: 96, name: 'Fuchsia City', category: 'Cidade / Pesca', encounters: [129] },
  { id: 135, name: 'Safari Zone', category: 'Especial', encounters: [35, 111, 115, 123] },
  { id: 142, name: 'Seafoam Islands', category: 'Caverna', encounters: [86, 88, 120] },
  { id: 119, name: 'Route 19', category: 'Água', encounters: [72, 129] },
  { id: 120, name: 'Route 20', category: 'Água', encounters: [72, 129] },
  { id: 97, name: 'Cinnabar Island', category: 'Ilha / Fóssil', encounters: [129] },
  { id: 143, name: 'Pokémon Mansion', category: 'Ruína', encounters: [88, 109, 137] },
  { id: 121, name: 'Route 21', category: 'Água', encounters: [72, 129] },
  { id: 140, name: 'Power Plant', category: 'Especial', encounters: [81, 100, 125] },
  { id: 123, name: 'Route 23', category: 'Rota', encounters: [19, 21, 132, 142] },
  { id: 133, name: 'Victory Road', category: 'Caverna', encounters: [41, 64, 75, 147] }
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

const GEN3_NATIONAL_LIST = [
  'Treecko','Grovyle','Sceptile','Torchic','Combusken','Blaziken','Mudkip','Marshtomp','Swampert',
  'Poochyena','Mightyena','Zigzagoon','Linoone','Wurmple','Silcoon','Beautifly','Cascoon','Dustox',
  'Lotad','Lombre','Ludicolo','Seedot','Nuzleaf','Shiftry','Taillow','Swellow','Wingull','Pelipper',
  'Ralts','Kirlia','Gardevoir','Surskit','Masquerain','Shroomish','Breloom','Slakoth','Vigoroth','Slaking',
  'Nincada','Ninjask','Shedinja','Whismur','Loudred','Exploud','Makuhita','Hariyama','Azurill','Nosepass',
  'Skitty','Delcatty','Sableye','Mawile','Aron','Lairon','Aggron','Meditite','Medicham','Electrike','Manectric',
  'Plusle','Minun','Volbeat','Illumise','Roselia','Gulpin','Swalot','Carvanha','Sharpedo','Wailmer','Wailord',
  'Numel','Camerupt','Torkoal','Spoink','Grumpig','Spinda','Trapinch','Vibrava','Flygon','Cacnea','Cacturne',
  'Swablu','Altaria','Zangoose','Seviper','Lunatone','Solrock','Barboach','Whiscash','Corphish','Crawdaunt',
  'Baltoy','Claydol','Lileep','Cradily','Anorith','Armaldo','Feebas','Milotic','Castform','Kecleon',
  'Shuppet','Banette','Duskull','Dusclops','Tropius','Chimecho','Absol','Wynaut','Snorunt','Glalie',
  'Spheal','Sealeo','Walrein','Clamperl','Huntail','Gorebyss','Relicanth','Luvdisc','Bagon','Shelgon','Salamence',
  'Beldum','Metang','Metagross','Regirock','Regice','Registeel','Latias','Latios','Kyogre','Groudon','Rayquaza',
  'Jirachi','Deoxys'
];

// SPECIES_NAMES indexado pelo National Dex (1..386) para alinhar com PokeAPI sprites e encounters
export const SPECIES_NAMES = {};
const NATIONAL_NAME_TO_ID = {};
GEN1_2_LIST.forEach((name, idx) => {
  const natId = idx + 1;
  SPECIES_NAMES[natId] = name;
  NATIONAL_NAME_TO_ID[name] = natId;
});
GEN3_NATIONAL_LIST.forEach((name, idx) => {
  const natId = 252 + idx;
  SPECIES_NAMES[natId] = name;
  NATIONAL_NAME_TO_ID[name] = natId;
});

// Converte o ID interno de especie da RAM de Gen 3 (1..411) para o National Dex (1..386)
export const GEN3_INTERNAL_TO_NATIONAL = {};
for (let id = 1; id <= 251; id++) {
  GEN3_INTERNAL_TO_NATIONAL[id] = id;
}
GEN3_INTERNAL_LIST.forEach((name, idx) => {
  GEN3_INTERNAL_TO_NATIONAL[277 + idx] = NATIONAL_NAME_TO_ID[name];
});

export function internalToNationalSpeciesId(internalId) {
  return GEN3_INTERNAL_TO_NATIONAL[internalId] || 0;
}

export function getRoutesForGame(gameVersion) {
  return gameVersion === 'firered' ? KANTO_ROUTES : HOENN_ROUTES;
}

export function getSpeciesName(speciesId) {
  return SPECIES_NAMES[speciesId] || `Pokémon #${speciesId}`;
}

const HOENN_OVERWORLD_MAP_TO_ROUTE = {
  0: 7, 1: 8, 2: 9, 3: 10, 4: 11, 5: 12, 6: 13, 7: 14, 8: 15,
  9: 0, 10: 1, 11: 2, 12: 3, 13: 4, 14: 5, 15: 6
};

const HOENN_INDOOR_GROUP_TO_ROUTE = {
  1: 0, 2: 1, 3: 2, 4: 3, 5: 4, 6: 5, 7: 6,
  8: 7, 9: 8, 10: 9, 11: 10, 12: 11, 13: 12, 14: 13, 15: 14, 16: 15
};

const KANTO_OVERWORLD_MAP_TO_ROUTE = {
  0: 88, 1: 89, 2: 90, 3: 91, 4: 92, 5: 94, 6: 93, 7: 96, 8: 97, 9: 98, 10: 95
};

/**
 * Converte (mapGroup, mapNum) de SaveBlock1 para o ID de rota da tabela oficial da Gen 3.
 */
export function mapCoordsToRouteId(gameVersion, mapGroup, mapNum) {
  if (gameVersion === 'firered') {
    if (mapGroup === 3) {
      if (KANTO_OVERWORLD_MAP_TO_ROUTE[mapNum] !== undefined) {
        return KANTO_OVERWORLD_MAP_TO_ROUTE[mapNum];
      }
      if (mapNum >= 19 && mapNum <= 43) {
        return 101 + (mapNum - 19);
      }
    }
    if (mapGroup === 1) {
      if (mapNum === 0) return 131; // Viridian Forest
      if (mapNum >= 1 && mapNum <= 3) return 132; // Mt. Moon
      if (mapNum >= 14 && mapNum <= 16) return 134; // Diglett's Cave
      if (mapNum >= 17 && mapNum <= 18) return 136; // Rock Tunnel
      if (mapNum >= 19 && mapNum <= 25) return 141; // Pokemon Tower
      if (mapNum >= 26 && mapNum <= 30) return 142; // Seafoam Islands
      if (mapNum >= 31 && mapNum <= 34) return 143; // Pokemon Mansion
      if (mapNum === 35) return 140; // Power Plant
      if (mapNum >= 36 && mapNum <= 38) return 133; // Victory Road
    }
    return null;
  }

  // Hoenn (Emerald)
  if (mapGroup === 0) {
    if (HOENN_OVERWORLD_MAP_TO_ROUTE[mapNum] !== undefined) {
      return HOENN_OVERWORLD_MAP_TO_ROUTE[mapNum];
    }
    if (mapNum >= 16 && mapNum <= 51) {
      return mapNum;
    }
    return null;
  }
  if (HOENN_INDOOR_GROUP_TO_ROUTE[mapGroup] !== undefined) {
    return HOENN_INDOOR_GROUP_TO_ROUTE[mapGroup];
  }
  if (mapGroup === 24) {
    if (mapNum <= 3) return 63; // Meteor Falls
    if (mapNum === 4) return 60; // Rusturf Tunnel
    if (mapNum >= 7 && mapNum <= 10) return 55; // Granite Cave
    if (mapNum === 11) return 59; // Petalburg Woods
    if (mapNum === 12) return 56; // Mt. Chimney
    if (mapNum === 13) return 76; // Jagged Pass
    if (mapNum === 14) return 74; // Fiery Path
    if (mapNum >= 15 && mapNum <= 22) return 65; // Mt. Pyre
    if (mapNum >= 23 && mapNum <= 29) return 66; // Hideout
    if (mapNum >= 30 && mapNum <= 39) return 68; // Seafloor Cavern
    if (mapNum >= 40 && mapNum <= 42) return 72; // Cave of Origin
    if (mapNum >= 43 && mapNum <= 45) return 70; // Victory Road
    if (mapNum >= 46 && mapNum <= 51) return 67; // Shoal Cave
    if (mapNum >= 52 && mapNum <= 53) return 62; // New Mauville
    if (mapNum >= 54 && mapNum <= 66) return 61; // Abandoned Ship
    if (mapNum === 69) return 80; // Scorched Slab
    if (mapNum === 71) return 82; // Desert Ruins
    if (mapNum >= 76 && mapNum <= 77) return 78; // Sealed Chamber
    if (mapNum >= 81 && mapNum <= 86) return 85; // Sky Pillar
  }
  if (mapGroup === 26) {
    if (mapNum <= 5) return 57; // Safari Zone
    return 58; // Battle Frontier
  }
  return null;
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
