// Banco completo de rotas oficiais (Met Location IDs da 3ª Geração — Hoenn & Kanto),
// tabela completa das 386 espécies da 3ª Geração e codificação de texto proprietária do GBA.

export const HOENN_ROUTES = [
  { id: 16, name: 'Route 101', category: 'Inicial / Rota', encounters: [252, 255, 258, 261, 263, 265] },
  { id: 18, name: 'Route 103', category: 'Rota', encounters: [261, 263, 278, 276] },
  { id: 17, name: 'Route 102', category: 'Rota', encounters: [261, 263, 265, 280, 270, 273] },
  { id: 7, name: 'Petalburg City', category: 'Cidade / Pesca', requiresRod: true, encounters: [129, 118, 341] },
  { id: 19, name: 'Route 104', category: 'Rota', encounters: [261, 263, 265, 276, 278, 298] },
  { id: 59, name: 'Petalburg Woods', category: 'Floresta', encounters: [261, 265, 266, 268, 276, 285, 287] },
  { id: 31, name: 'Route 116', category: 'Rota', encounters: [261, 276, 290, 293, 300] },
  { id: 60, name: 'Rusturf Tunnel', category: 'Caverna', encounters: [293] },
  { id: 2, name: 'Dewford Town', category: 'Cidade / Pesca', requiresRod: true, encounters: [72, 129] },
  { id: 55, name: 'Granite Cave', category: 'Caverna', encounters: [41, 63, 74, 296, 302, 304] },
  { id: 20, name: 'Route 105', category: 'Água / Pesca', requiresRod: true, encounters: [72, 129, 320] },
  { id: 21, name: 'Route 106', category: 'Água / Pesca', requiresRod: true, encounters: [72, 129, 320] },
  { id: 22, name: 'Route 107', category: 'Água / Pesca', requiresRod: true, encounters: [72, 129, 320] },
  { id: 23, name: 'Route 108', category: 'Água / Pesca', requiresRod: true, encounters: [72, 129, 320] },
  { id: 61, name: 'Abandoned Ship', category: 'Especial / Pesca', requiresRod: true, encounters: [72, 129, 320] },
  { id: 24, name: 'Route 109', category: 'Praia / Pesca', requiresRod: true, encounters: [72, 129, 320] },
  { id: 8, name: 'Slateport City', category: 'Cidade / Pesca', requiresRod: true, encounters: [72, 129, 320] },
  { id: 25, name: 'Route 110', category: 'Rota', encounters: [43, 261, 278, 309, 311, 312, 316] },
  { id: 62, name: 'New Mauville', category: 'Especial', encounters: [81, 82, 100, 101] },
  { id: 32, name: 'Route 117', category: 'Rota', encounters: [43, 261, 298, 313, 314, 315] },
  { id: 26, name: 'Route 111 (Deserto)', category: 'Rota', encounters: [27, 328, 331, 343] },
  { id: 82, name: 'Desert Ruins', category: 'Caverna', encounters: [377] },
  { id: 27, name: 'Route 112', category: 'Rota', encounters: [298, 322] },
  { id: 74, name: 'Fiery Path', category: 'Caverna', encounters: [88, 109, 218, 322, 324] },
  { id: 76, name: 'Jagged Pass', category: 'Montanha', encounters: [66, 322, 325] },
  { id: 28, name: 'Route 113', category: 'Rota', encounters: [27, 218, 227, 327] },
  { id: 29, name: 'Route 114', category: 'Rota', encounters: [270, 273, 333, 336] },
  { id: 63, name: 'Meteor Falls', category: 'Caverna', encounters: [41, 42, 338, 371] },
  { id: 30, name: 'Route 115', category: 'Rota', encounters: [39, 276, 277, 333] },
  { id: 33, name: 'Route 118', category: 'Rota', encounters: [263, 264, 278, 309, 310, 352] },
  { id: 34, name: 'Route 119', category: 'Rota', encounters: [43, 263, 264, 352, 357] },
  { id: 35, name: 'Route 120', category: 'Rota', encounters: [43, 261, 262, 298, 352, 359] },
  { id: 80, name: 'Scorched Slab', category: 'Caverna', encounters: [42] },
  { id: 36, name: 'Route 121', category: 'Rota', encounters: [43, 44, 261, 262, 278, 353, 352] },
  { id: 57, name: 'Safari Zone (Hoenn)', category: 'Especial', encounters: [43, 127, 177, 203, 214, 234] },
  { id: 37, name: 'Route 122', category: 'Água / Pesca', requiresRod: true, encounters: [72, 129, 318, 320] },
  { id: 65, name: 'Mt. Pyre', category: 'Montanha', encounters: [37, 278, 353, 355, 358] },
  { id: 38, name: 'Route 123', category: 'Rota', encounters: [43, 44, 261, 262, 278, 353] },
  { id: 12, name: 'Lilycove City', category: 'Cidade / Pesca', requiresRod: true, encounters: [72, 129, 120, 320] },
  { id: 39, name: 'Route 124', category: 'Água / Pesca', requiresRod: true, encounters: [72, 129, 318, 320] },
  { id: 50, name: 'Underwater (Route 124)', category: 'Subaquático', requiresRod: true, encounters: [170, 366, 369] },
  { id: 13, name: 'Mossdeep City', category: 'Cidade / Pesca', requiresRod: true, encounters: [72, 129, 320] },
  { id: 40, name: 'Route 125', category: 'Água / Pesca', requiresRod: true, encounters: [72, 129, 318, 320] },
  { id: 67, name: 'Shoal Cave', category: 'Caverna', encounters: [41, 42, 361, 363] },
  { id: 41, name: 'Route 126', category: 'Água / Pesca', requiresRod: true, encounters: [72, 129, 318, 320] },
  { id: 51, name: 'Underwater (Route 126)', category: 'Subaquático', requiresRod: true, encounters: [170, 366, 369] },
  { id: 14, name: 'Sootopolis City', category: 'Cidade / Pesca', requiresRod: true, encounters: [129, 130] },
  { id: 42, name: 'Route 127', category: 'Água / Pesca', requiresRod: true, encounters: [72, 129, 318, 320] },
  { id: 43, name: 'Route 128', category: 'Água / Pesca', requiresRod: true, encounters: [72, 129, 320, 370] },
  { id: 68, name: 'Seafloor Cavern', category: 'Caverna', encounters: [41, 42] },
  { id: 44, name: 'Route 129', category: 'Água / Pesca', requiresRod: true, encounters: [72, 129, 320, 321] },
  { id: 45, name: 'Route 130', category: 'Água / Pesca', requiresRod: true, encounters: [72, 129, 320, 360] },
  { id: 71, name: 'Mirage Island', category: 'Especial', encounters: [360] },
  { id: 46, name: 'Route 131', category: 'Água / Pesca', requiresRod: true, encounters: [72, 129, 320] },
  { id: 85, name: 'Sky Pillar', category: 'Torre', encounters: [42, 302, 344, 356, 334, 384] },
  { id: 6, name: 'Pacifidlog Town', category: 'Cidade / Pesca', requiresRod: true, encounters: [72, 129, 320] },
  { id: 47, name: 'Route 132', category: 'Água / Pesca', requiresRod: true, encounters: [72, 116, 129, 318, 320] },
  { id: 48, name: 'Route 133', category: 'Água / Pesca', requiresRod: true, encounters: [72, 116, 129, 318, 320] },
  { id: 49, name: 'Route 134', category: 'Água / Pesca', requiresRod: true, encounters: [72, 116, 129, 318, 320] },
  { id: 15, name: 'Ever Grande City', category: 'Cidade / Pesca', requiresRod: true, encounters: [72, 129, 320, 370] },
  { id: 70, name: 'Victory Road (Hoenn)', category: 'Caverna', encounters: [42, 297, 303, 305, 307, 294] }
];

export const KANTO_ROUTES = [
  { id: 88, name: 'Pallet Town', category: 'Inicial / Cidade', encounters: [1, 4, 7] },
  { id: 101, name: 'Route 1', category: 'Rota', encounters: [16, 19] },
  { id: 89, name: 'Viridian City', category: 'Cidade / Pesca', requiresRod: true, encounters: [60, 118, 129] },
  { id: 122, name: 'Route 22', category: 'Rota', encounters: [19, 21, 56] },
  { id: 102, name: 'Route 2', category: 'Rota', encounters: [10, 13, 16, 19] },
  { id: 131, name: 'Viridian Forest', category: 'Floresta', encounters: [10, 13, 25] },
  { id: 103, name: 'Route 3', category: 'Rota', encounters: [16, 21, 32, 39, 56] },
  { id: 132, name: 'Mt. Moon', category: 'Caverna', encounters: [35, 41, 46, 74] },
  { id: 104, name: 'Route 4', category: 'Rota', encounters: [19, 21, 23, 27, 56] },
  { id: 91, name: 'Cerulean City', category: 'Cidade / Pesca', requiresRod: true, encounters: [60, 98, 118, 129] },
  { id: 124, name: 'Route 24', category: 'Rota', encounters: [10, 13, 16, 43, 63, 69] },
  { id: 125, name: 'Route 25', category: 'Rota', encounters: [10, 13, 16, 43, 63, 69] },
  { id: 105, name: 'Route 5', category: 'Rota', encounters: [16, 43, 52, 69] },
  { id: 106, name: 'Route 6', category: 'Rota', encounters: [16, 43, 52, 69] },
  { id: 94, name: 'Vermilion City', category: 'Cidade / Pesca', requiresRod: true, encounters: [72, 90, 98, 120, 129] },
  { id: 111, name: 'Route 11', category: 'Rota', encounters: [21, 23, 27, 96] },
  { id: 134, name: "Diglett's Cave", category: 'Caverna', encounters: [50, 51] },
  { id: 109, name: 'Route 9', category: 'Rota', encounters: [19, 21, 23, 27] },
  { id: 110, name: 'Route 10', category: 'Rota', encounters: [21, 23, 27, 100] },
  { id: 136, name: 'Rock Tunnel', category: 'Caverna', encounters: [41, 56, 66, 74, 95] },
  { id: 108, name: 'Route 8', category: 'Rota', encounters: [16, 23, 37, 52, 58] },
  { id: 107, name: 'Route 7', category: 'Rota', encounters: [16, 37, 43, 52, 58] },
  { id: 141, name: 'Pokémon Tower', category: 'Torre', encounters: [92, 93, 104] },
  { id: 112, name: 'Route 12', category: 'Rota', encounters: [16, 43, 48, 69, 143] },
  { id: 113, name: 'Route 13', category: 'Rota', encounters: [16, 43, 48, 69, 132] },
  { id: 114, name: 'Route 14', category: 'Rota', encounters: [16, 43, 48, 69, 132] },
  { id: 115, name: 'Route 15', category: 'Rota', encounters: [16, 43, 48, 69, 132] },
  { id: 116, name: 'Route 16', category: 'Rota', encounters: [19, 21, 84, 143] },
  { id: 117, name: 'Route 17 (Cycling Road)', category: 'Rota', encounters: [21, 22, 84] },
  { id: 118, name: 'Route 18', category: 'Rota', encounters: [21, 22, 84] },
  { id: 96, name: 'Fuchsia City', category: 'Cidade / Pesca', requiresRod: true, encounters: [60, 118, 129, 130] },
  { id: 135, name: 'Safari Zone', category: 'Especial', encounters: [29, 32, 46, 102, 111, 115, 123, 147] },
  { id: 142, name: 'Seafoam Islands', category: 'Caverna', encounters: [54, 79, 86, 90, 98, 120] },
  { id: 119, name: 'Route 19', category: 'Água / Pesca', requiresRod: true, encounters: [72, 116, 129] },
  { id: 120, name: 'Route 20', category: 'Água / Pesca', requiresRod: true, encounters: [72, 116, 129] },
  { id: 97, name: 'Cinnabar Island', category: 'Ilha / Pesca', requiresRod: true, encounters: [72, 90, 116, 120, 129] },
  { id: 143, name: 'Pokémon Mansion', category: 'Ruína', encounters: [37, 58, 88, 109, 132] },
  { id: 121, name: 'Route 21', category: 'Água / Pesca', requiresRod: true, encounters: [72, 114, 129] },
  { id: 140, name: 'Power Plant', category: 'Especial', encounters: [25, 81, 82, 100, 125] },
  { id: 123, name: 'Route 23', category: 'Rota', encounters: [21, 22, 23, 56, 57] },
  { id: 133, name: 'Victory Road', category: 'Caverna', encounters: [41, 42, 66, 67, 74, 95, 105] }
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

// Ordem OFICIAL dos índices internos da 3ª Geração (277..411) mapeados para o National Dex (252..386)
const GEN3_INTERNAL_ENTRIES = [
  [277, 252, 'Treecko'], [278, 253, 'Grovyle'], [279, 254, 'Sceptile'],
  [280, 255, 'Torchic'], [281, 256, 'Combusken'], [282, 257, 'Blaziken'],
  [283, 258, 'Mudkip'], [284, 259, 'Marshtomp'], [285, 260, 'Swampert'],
  [286, 261, 'Poochyena'], [287, 262, 'Mightyena'],
  [288, 263, 'Zigzagoon'], [289, 264, 'Linoone'],
  [290, 265, 'Wurmple'], [291, 266, 'Silcoon'], [292, 267, 'Beautifly'], [293, 268, 'Cascoon'], [294, 269, 'Dustox'],
  [295, 270, 'Lotad'], [296, 271, 'Lombre'], [297, 272, 'Ludicolo'],
  [298, 273, 'Seedot'], [299, 274, 'Nuzleaf'], [300, 275, 'Shiftry'],
  [301, 290, 'Nincada'], [302, 291, 'Ninjask'], [303, 292, 'Shedinja'],
  [304, 276, 'Taillow'], [305, 277, 'Swellow'],
  [306, 285, 'Shroomish'], [307, 286, 'Breloom'],
  [308, 327, 'Spinda'],
  [309, 278, 'Wingull'], [310, 279, 'Pelipper'],
  [311, 283, 'Surskit'], [312, 284, 'Masquerain'],
  [313, 320, 'Wailmer'], [314, 321, 'Wailord'],
  [315, 300, 'Skitty'], [316, 301, 'Delcatty'],
  [317, 352, 'Kecleon'],
  [318, 343, 'Baltoy'], [319, 344, 'Claydol'],
  [320, 299, 'Nosepass'],
  [321, 324, 'Torkoal'],
  [322, 302, 'Sableye'],
  [323, 339, 'Barboach'], [324, 340, 'Whiscash'],
  [325, 370, 'Luvdisc'],
  [326, 341, 'Corphish'], [327, 342, 'Crawdaunt'],
  [328, 349, 'Feebas'], [329, 350, 'Milotic'],
  [330, 318, 'Carvanha'], [331, 319, 'Sharpedo'],
  [332, 328, 'Trapinch'], [333, 329, 'Vibrava'], [334, 330, 'Flygon'],
  [335, 296, 'Makuhita'], [336, 297, 'Hariyama'],
  [337, 309, 'Electrike'], [338, 310, 'Manectric'],
  [339, 322, 'Numel'], [340, 323, 'Camerupt'],
  [341, 363, 'Spheal'], [342, 364, 'Sealeo'], [343, 365, 'Walrein'],
  [344, 331, 'Cacnea'], [345, 332, 'Cacturne'],
  [346, 361, 'Snorunt'], [347, 362, 'Glalie'],
  [348, 337, 'Lunatone'], [349, 338, 'Solrock'],
  [350, 298, 'Azurill'],
  [351, 325, 'Spoink'], [352, 326, 'Grumpig'],
  [353, 311, 'Plusle'], [354, 312, 'Minun'],
  [355, 303, 'Mawile'],
  [356, 307, 'Meditite'], [357, 308, 'Medicham'],
  [358, 333, 'Swablu'], [359, 334, 'Altaria'],
  [360, 360, 'Wynaut'],
  [361, 355, 'Duskull'], [362, 356, 'Dusclops'],
  [363, 315, 'Roselia'],
  [364, 287, 'Slakoth'], [365, 288, 'Vigoroth'], [366, 289, 'Slaking'],
  [367, 316, 'Gulpin'], [368, 317, 'Swalot'],
  [369, 357, 'Tropius'],
  [370, 293, 'Whismur'], [371, 294, 'Loudred'], [372, 295, 'Exploud'],
  [373, 366, 'Clamperl'], [374, 367, 'Huntail'], [375, 368, 'Gorebyss'],
  [376, 359, 'Absol'],
  [377, 353, 'Shuppet'], [378, 354, 'Banette'],
  [379, 336, 'Seviper'],
  [380, 335, 'Zangoose'],
  [381, 369, 'Relicanth'],
  [382, 304, 'Aron'], [383, 305, 'Lairon'], [384, 306, 'Aggron'],
  [385, 351, 'Castform'],
  [386, 313, 'Volbeat'], [387, 314, 'Illumise'],
  [388, 345, 'Lileep'], [389, 346, 'Cradily'],
  [390, 347, 'Anorith'], [391, 348, 'Armaldo'],
  [392, 280, 'Ralts'], [393, 281, 'Kirlia'], [394, 282, 'Gardevoir'],
  [395, 371, 'Bagon'], [396, 372, 'Shelgon'], [397, 373, 'Salamence'],
  [398, 374, 'Beldum'], [399, 375, 'Metang'], [400, 376, 'Metagross'],
  [401, 377, 'Regirock'], [402, 378, 'Regice'], [403, 379, 'Registeel'],
  [404, 382, 'Kyogre'], [405, 383, 'Groudon'], [406, 384, 'Rayquaza'],
  [407, 380, 'Latias'], [408, 381, 'Latios'],
  [409, 385, 'Jirachi'], [410, 386, 'Deoxys'], [411, 358, 'Chimecho']
];

const GEN3_INTERNAL_TO_NATIONAL = {};
export const SPECIES_NAMES = {};

GEN1_2_LIST.forEach((name, idx) => {
  SPECIES_NAMES[idx + 1] = name;
});
GEN3_INTERNAL_ENTRIES.forEach(([internalId, nationalId, name]) => {
  GEN3_INTERNAL_TO_NATIONAL[internalId] = nationalId;
  SPECIES_NAMES[nationalId] = name;
});

export function getNationalDexId(speciesId) {
  const id = Number(speciesId);
  if (!id || id < 1) return 0;
  if (id <= 251) return id;
  if (id >= 252 && id <= 276) return 0; // Slots vazios entre Celebi (251) e Treecko (277) na RAM Gen 3
  if (id >= 277 && id <= 411) return GEN3_INTERNAL_TO_NATIONAL[id] || 0;
  return id;
}

export function getRoutesForGame(gameVersion) {
  return gameVersion === 'firered' ? KANTO_ROUTES : HOENN_ROUTES;
}

export function getSpeciesName(nationalDexId) {
  const id = Number(nationalDexId);
  return SPECIES_NAMES[id] || `Pokémon #${nationalDexId}`;
}

const GBA_CHAR_MAP = {
  0x00: ' ',
  0xA1: '0', 0xA2: '1', 0xA3: '2', 0xA4: '3', 0xA5: '4',
  0xA6: '5', 0xA7: '6', 0xA8: '7', 0xA9: '8', 0xAA: '9',
  0xAB: '!', 0xAC: '?', 0xAD: '.', 0xAE: '-',
  0xB4: "'", 0xB5: '♂', 0xB6: '♀', 0xB8: ',', 0xB9: '…', 0xBA: '/',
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
  const clean = String(str || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .slice(0, maxLength);
  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i];
    buf[i] = REVERSE_GBA_CHAR_MAP[ch] ?? 0x00;
  }
  return buf;
}
