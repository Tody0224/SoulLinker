/**
 * Catálogo completo de rotas, áreas e espécies da Geração 5 (Unova):
 * - Pokémon Black / White ('bw')
 * - Pokémon Black 2 / White 2 ('b2w2')
 * 100% offline, compatível com Cross-Origin-Embedder-Policy: require-corp.
 */

export const NDS_GAME_VERSIONS = new Set(['bw', 'b2w2']);

export function isNdsGameVersion(version) {
  return NDS_GAME_VERSIONS.has(String(version || '').toLowerCase());
}

export const GEN5_SPECIES_NAMES = {
  // Retornos clássicos presentes na Pokédex Regional de Unova (B2W2)
  25: 'Pikachu', 27: 'Sandshrew', 28: 'Sandslash', 35: 'Clefairy', 37: 'Vulpix',
  39: 'Jigglypuff', 41: 'Zubat', 42: 'Golbat', 52: 'Meowth', 54: 'Psyduck',
  55: 'Golduck', 58: 'Growlithe', 60: 'Poliwag', 79: 'Slowpoke', 81: 'Magnemite',
  82: 'Magneton', 86: 'Seel', 87: 'Dewgong', 88: 'Grimer', 89: 'Muk',
  90: 'Shellder', 95: 'Onix', 102: 'Exeggcute', 108: 'Lickitung', 109: 'Koffing',
  110: 'Weezing', 114: 'Tangela', 116: 'Horsea', 120: 'Staryu', 121: 'Starmie',
  125: 'Electabuzz', 126: 'Magmar', 127: 'Pinsir', 131: 'Lapras', 132: 'Ditto',
  133: 'Eevee', 147: 'Dratini', 170: 'Chinchou', 173: 'Cleffa', 174: 'Igglybuff',
  179: 'Mareep', 180: 'Flaaffy', 183: 'Marill', 184: 'Azumarill', 191: 'Sunkern',
  192: 'Sunflora', 193: 'Yanma', 200: 'Misdreavus', 206: 'Dunsparce', 207: 'Gligar',
  209: 'Snubbull', 213: 'Shuckle', 214: 'Heracross', 215: 'Sneasel', 220: 'Swinub',
  221: 'Piloswine', 222: 'Corsola', 223: 'Remoraid', 225: 'Delibird', 226: 'Mantine',
  227: 'Skarmory', 239: 'Elekid', 240: 'Magby', 246: 'Larvitar', 247: 'Pupitar',
  278: 'Wingull', 279: 'Pelipper', 298: 'Azurill', 299: 'Nosepass', 300: 'Skitty',
  302: 'Sableye', 303: 'Mawile', 304: 'Aron', 305: 'Lairon', 315: 'Roselia',
  318: 'Carvanha', 320: 'Wailmer', 322: 'Numel', 323: 'Camerupt', 325: 'Spoink',
  326: 'Grumpig', 328: 'Trapinch', 329: 'Vibrava', 333: 'Swablu', 334: 'Altaria',
  335: 'Zangoose', 336: 'Seviper', 337: 'Lunatone', 338: 'Solrock', 339: 'Barboach',
  341: 'Corphish', 343: 'Baltoy', 344: 'Claydol', 351: 'Castform', 353: 'Shuppet',
  354: 'Banette', 357: 'Tropius', 359: 'Absol', 363: 'Spheal', 364: 'Sealeo',
  370: 'Luvdisc', 375: 'Metang', 401: 'Kricketot', 415: 'Combee', 418: 'Buizel',
  419: 'Floatzel', 425: 'Drifloon', 426: 'Drifblim', 427: 'Buneary', 431: 'Glameow',
  436: 'Bronzor', 437: 'Bronzong', 447: 'Riolu', 451: 'Skorupi', 452: 'Drapion',
  453: 'Croagunk', 456: 'Finneon', 458: 'Mantyke',

  // Geração 5 (Unova #494–#649)
  494: 'Victini', 495: 'Snivy', 496: 'Servine', 497: 'Serperior',
  498: 'Tepig', 499: 'Pignite', 500: 'Emboar',
  501: 'Oshawott', 502: 'Dewott', 503: 'Samurott',
  504: 'Patrat', 505: 'Watchog', 506: 'Lillipup', 507: 'Herdier', 508: 'Stoutland',
  509: 'Purrloin', 510: 'Liepard', 511: 'Pansage', 512: 'Simisage',
  513: 'Pansear', 514: 'Simisear', 515: 'Panpour', 516: 'Simipour',
  517: 'Munna', 518: 'Musharna', 519: 'Pidove', 520: 'Tranquill', 521: 'Unfezant',
  522: 'Blitzle', 523: 'Zebstrika', 524: 'Roggenrola', 525: 'Boldore', 526: 'Gigalith',
  527: 'Woobat', 528: 'Swoobat', 529: 'Drilbur', 530: 'Excadrill',
  531: 'Audino', 532: 'Timburr', 533: 'Gurdurr', 534: 'Conkeldurr',
  535: 'Tympole', 536: 'Palpitoad', 537: 'Seismitoad', 538: 'Throh', 539: 'Sawk',
  540: 'Sewaddle', 541: 'Swadloon', 542: 'Leavanny', 543: 'Venipede', 544: 'Whirlipede', 545: 'Scolipede',
  546: 'Cottonee', 547: 'Whimsicott', 548: 'Petilil', 549: 'Lilligant', 550: 'Basculin',
  551: 'Sandile', 552: 'Krokorok', 553: 'Krookodile', 554: 'Darumaka', 555: 'Darmanitan',
  556: 'Maractus', 557: 'Dwebble', 558: 'Crustle', 559: 'Scraggy', 560: 'Scrafty',
  561: 'Sigilyph', 562: 'Yamask', 563: 'Cofagrigus', 564: 'Tirtouga', 565: 'Carracosta',
  566: 'Archen', 567: 'Archeops', 568: 'Trubbish', 569: 'Garbodor',
  570: 'Zorua', 571: 'Zoroark', 572: 'Minccino', 573: 'Cinccino',
  574: 'Gothita', 575: 'Gothorita', 576: 'Gothitelle', 577: 'Solosis', 578: 'Duosion', 579: 'Reuniclus',
  580: 'Ducklett', 581: 'Swanna', 582: 'Vanillite', 583: 'Vanillish', 584: 'Vanilluxe',
  585: 'Deerling', 586: 'Sawsbuck', 587: 'Emolga', 588: 'Karrablast', 589: 'Escavalier',
  590: 'Foongus', 591: 'Amoonguss', 592: 'Frillish', 593: 'Jellicent', 594: 'Alomomola',
  595: 'Joltik', 596: 'Galvantula', 597: 'Ferroseed', 598: 'Ferrothorn',
  599: 'Klink', 600: 'Klang', 601: 'Klinklang', 602: 'Tynamo', 603: 'Eelektrik', 604: 'Eelektross',
  605: 'Elgyem', 606: 'Beheeyem', 607: 'Litwick', 608: 'Lampent', 609: 'Chandelure',
  610: 'Axew', 611: 'Fraxure', 612: 'Haxorus', 613: 'Cubchoo', 614: 'Beartic',
  615: 'Cryogonal', 616: 'Shelmet', 617: 'Accelgor', 618: 'Stunfisk',
  619: 'Mienfoo', 620: 'Mienshao', 621: 'Druddigon', 622: 'Golett', 623: 'Golurk',
  624: 'Pawniard', 625: 'Bisharp', 626: 'Bouffalant', 627: 'Rufflet', 628: 'Braviary',
  629: 'Vullaby', 630: 'Mandibuzz', 631: 'Heatmor', 632: 'Durant',
  633: 'Deino', 634: 'Zweilous', 635: 'Hydreigon', 636: 'Larvesta', 637: 'Volcarona',
  638: 'Cobalion', 639: 'Terrakion', 640: 'Virizion', 641: 'Tornadus', 642: 'Thundurus',
  643: 'Reshiram', 644: 'Zekrom', 645: 'Landorus', 646: 'Kyurem'
};

export function getGen5SpeciesName(id) {
  return GEN5_SPECIES_NAMES[Number(id)] || `Pokémon #${id}`;
}

export const BW_ROUTES = [
  { id: 5001, name: 'Nuvema Town (Inicial)', category: 'Inicial', encounters: [495, 498, 501] },
  { id: 5002, name: 'Route 1', category: 'Rota', encounters: [504, 506, 531, 550] },
  { id: 5003, name: 'Route 2', category: 'Rota', encounters: [504, 506, 509, 531] },
  { id: 5004, name: 'Dreamyard', category: 'Especial', encounters: [511, 513, 515, 504, 509, 517, 531] },
  { id: 5005, name: 'Route 3', category: 'Rota', encounters: [504, 506, 509, 519, 522, 531, 550] },
  { id: 5006, name: 'Wellspring Cave', category: 'Caverna', encounters: [524, 527, 529] },
  { id: 5007, name: 'Pinwheel Forest (Exterior)', category: 'Especial', encounters: [519, 532, 535, 538, 539, 531] },
  { id: 5008, name: 'Pinwheel Forest (Interior)', category: 'Especial', encounters: [519, 540, 543, 546, 548, 531] },
  { id: 5009, name: 'Route 4', category: 'Rota', encounters: [551, 554, 559] },
  { id: 5010, name: 'Desert Resort', category: 'Especial', encounters: [551, 554, 556, 557, 559, 561] },
  { id: 5011, name: 'Relic Castle', category: 'Especial', encounters: [551, 562, 564, 566] },
  { id: 5012, name: 'Route 16', category: 'Rota', encounters: [505, 510, 520, 568, 572, 574, 577] },
  { id: 5013, name: 'Lostlorn Forest', category: 'Especial', encounters: [520, 541, 544, 546, 548, 587] },
  { id: 5014, name: 'Route 5', category: 'Rota', encounters: [509, 510, 568, 572, 574, 577, 587] },
  { id: 5015, name: 'Driftveil Drawbridge', category: 'Especial', encounters: [580] },
  { id: 5016, name: 'Cold Storage', category: 'Especial', encounters: [507, 532, 572, 582] },
  { id: 5017, name: 'Route 6', category: 'Rota', encounters: [520, 541, 585, 588, 590, 587, 550] },
  { id: 5018, name: 'Chargestone Cave', category: 'Caverna', encounters: [525, 595, 597, 599, 602, 529] },
  { id: 5019, name: 'Mistralton Cave', category: 'Caverna', encounters: [525, 527, 610, 529, 638] },
  { id: 5020, name: 'Route 7', category: 'Rota', encounters: [505, 520, 523, 585, 590, 613, 587] },
  { id: 5021, name: 'Celestial Tower', category: 'Especial', encounters: [605, 607] },
  { id: 5022, name: 'Twist Mountain', category: 'Caverna', encounters: [525, 527, 533, 613, 615, 529] },
  { id: 5023, name: 'Icirrus City', category: 'Cidade', encounters: [536, 616, 618] },
  { id: 5024, name: 'Dragonspiral Tower', category: 'Especial', encounters: [520, 586, 619, 621, 622] },
  { id: 5025, name: 'Moor of Icirrus', category: 'Especial', encounters: [536, 588, 616, 618] },
  { id: 5026, name: 'Route 8', category: 'Rota', encounters: [536, 588, 616, 618] },
  { id: 5027, name: 'Route 9', category: 'Rota', encounters: [510, 569, 572, 575, 578, 624] },
  { id: 5028, name: 'Route 10', category: 'Rota', encounters: [507, 538, 539, 591, 626, 627, 629] },
  { id: 5029, name: 'Victory Road', category: 'Caverna', encounters: [525, 527, 611, 619, 631, 632, 633, 530] },
  { id: 5030, name: 'Route 17 & 18', category: 'Rota', encounters: [505, 558, 559, 592, 594, 636] },
  { id: 5031, name: 'Route 11', category: 'Rota', encounters: [591, 624, 627, 629, 207, 335, 336] },
  { id: 5032, name: 'Village Bridge', category: 'Especial', encounters: [569, 590, 627, 629, 335, 336, 550] },
  { id: 5033, name: 'Route 12', category: 'Rota', encounters: [520, 590, 415, 214, 127, 191] },
  { id: 5034, name: 'Undella Town & Bay', category: 'Cidade', encounters: [592, 594, 279, 223, 226, 363] },
  { id: 5035, name: 'Route 13', category: 'Rota', encounters: [505, 510, 558, 279, 359, 426, 337, 338] },
  { id: 5036, name: 'Giant Chasm', category: 'Caverna', encounters: [221, 215, 337, 338, 375, 132, 646] },
  { id: 5037, name: 'Route 14', category: 'Rota', encounters: [591, 619, 627, 629, 334, 357, 426] },
  { id: 5038, name: 'Abundant Shrine', category: 'Especial', encounters: [591, 37, 200, 359, 436, 193] },
  { id: 5039, name: 'Route 15', category: 'Rota', encounters: [505, 510, 207, 247, 538, 539] }
];

export const B2W2_ROUTES = [
  { id: 5101, name: 'Aspertia City (Inicial)', category: 'Inicial', encounters: [495, 498, 501] },
  { id: 5102, name: 'Route 19', category: 'Rota', encounters: [504, 509, 531] },
  { id: 5103, name: 'Route 20', category: 'Rota', encounters: [504, 509, 519, 540, 191, 543, 531] },
  { id: 5104, name: 'Floccesy Ranch', category: 'Especial', encounters: [506, 509, 519, 179, 298, 54, 447] },
  { id: 5105, name: 'Virbank Complex', category: 'Especial', encounters: [504, 506, 519, 58, 81, 109, 239, 240] },
  { id: 5106, name: 'Castelia Sewers', category: 'Caverna', encounters: [41, 88, 531] },
  { id: 5107, name: 'Castelia City (Parque)', category: 'Cidade', encounters: [509, 519, 540, 546, 548, 133, 300, 427] },
  { id: 5108, name: 'Route 4', category: 'Rota', encounters: [551, 554, 559, 568, 572, 555] },
  { id: 5109, name: 'Desert Resort', category: 'Especial', encounters: [551, 554, 556, 557, 559, 561, 27, 328] },
  { id: 5110, name: 'Relic Castle', category: 'Especial', encounters: [551, 562, 27, 28, 95, 343, 637] },
  { id: 5111, name: 'Relic Passage', category: 'Caverna', encounters: [524, 527, 529, 532, 95, 533] },
  { id: 5112, name: 'Route 16', category: 'Rota', encounters: [510, 520, 568, 572, 574, 577, 587] },
  { id: 5113, name: 'Lostlorn Forest', category: 'Especial', encounters: [520, 541, 544, 546, 548, 315, 214, 127, 587] },
  { id: 5114, name: 'Route 5', category: 'Rota', encounters: [510, 568, 572, 574, 577, 587] },
  { id: 5115, name: 'Driftveil Drawbridge', category: 'Especial', encounters: [580] },
  { id: 5116, name: 'Driftveil City (Gift)', category: 'Cidade', encounters: [570] },
  { id: 5117, name: 'Route 6', category: 'Rota', encounters: [520, 541, 585, 588, 590, 587, 351] },
  { id: 5118, name: 'Mistralton Cave', category: 'Caverna', encounters: [525, 527, 610, 304, 529] },
  { id: 5119, name: 'Chargestone Cave', category: 'Caverna', encounters: [525, 595, 597, 599, 602, 299, 529] },
  { id: 5120, name: 'Route 7', category: 'Rota', encounters: [505, 520, 523, 585, 590, 613, 335, 336, 587] },
  { id: 5121, name: 'Celestial Tower', category: 'Especial', encounters: [605, 607, 42] },
  { id: 5122, name: 'Reversal Mountain', category: 'Caverna', encounters: [525, 527, 305, 322, 323, 325, 326, 329, 451, 227, 530] },
  { id: 5123, name: 'Strange House', category: 'Especial', encounters: [607, 42, 353, 354, 575, 578] },
  { id: 5124, name: 'Undella Town & Bay', category: 'Cidade', encounters: [592, 594, 279, 120, 458, 320, 363] },
  { id: 5125, name: 'Route 13', category: 'Rota', encounters: [523, 558, 279, 359, 426, 337, 338, 114, 638] },
  { id: 5126, name: 'Route 14', category: 'Rota', encounters: [591, 619, 334, 357, 426, 55] },
  { id: 5127, name: 'Abundant Shrine', category: 'Especial', encounters: [591, 37, 436, 437, 359, 334] },
  { id: 5128, name: 'Route 12', category: 'Rota', encounters: [520, 590, 415, 214, 127, 315, 192] },
  { id: 5129, name: 'Village Bridge', category: 'Especial', encounters: [569, 590, 335, 336, 55, 184, 550] },
  { id: 5130, name: 'Route 11', category: 'Rota', encounters: [591, 624, 207, 335, 336, 419, 184, 640] },
  { id: 5131, name: 'Route 9', category: 'Rota', encounters: [510, 569, 572, 575, 578, 624, 89] },
  { id: 5132, name: 'Seaside Cave', category: 'Caverna', encounters: [525, 527, 558, 592, 86, 87, 320, 603] },
  { id: 5133, name: 'Route 21', category: 'Rota', encounters: [592, 594, 458, 223, 320] },
  { id: 5134, name: 'Route 22', category: 'Rota', encounters: [591, 619, 279, 225, 337, 338, 639] },
  { id: 5135, name: 'Giant Chasm', category: 'Caverna', encounters: [221, 215, 337, 338, 375, 132, 35, 646] },
  { id: 5136, name: 'Route 23', category: 'Rota', encounters: [507, 538, 539, 591, 619, 626, 627, 629, 207] },
  { id: 5137, name: 'Victory Road', category: 'Caverna', encounters: [525, 527, 611, 621, 631, 632, 633, 354, 419, 530] },
  { id: 5138, name: 'Clay Tunnel', category: 'Caverna', encounters: [525, 527, 533, 95, 305, 530] },
  { id: 5139, name: 'Twist Mountain', category: 'Caverna', encounters: [525, 527, 533, 613, 615, 530] },
  { id: 5140, name: 'Dragonspiral Tower', category: 'Especial', encounters: [521, 586, 619, 621, 622] }
];

export function getGen5Routes(gameVersion) {
  return gameVersion === 'b2w2' ? B2W2_ROUTES : BW_ROUTES;
}

export function getGen5SpeciesList() {
  return Object.entries(GEN5_SPECIES_NAMES)
    .map(([id, name]) => ({ id: Number(id), name }))
    .sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));
}

const GEN5_BADGE_CACHE = new Map();

/**
 * Gera um ícone vetorial nítido e 100% offline para espécies Gen 5 (sem chamadas externas).
 */
export function buildGen5SpriteSvg(speciesId, label = '') {
  const key = `${speciesId}:${label}`;
  if (GEN5_BADGE_CACHE.has(key)) return GEN5_BADGE_CACHE.get(key);

  const safeName = String(label || getGen5SpeciesName(speciesId) || 'PK');
  const initials = safeName
    .replace(/[^a-zA-Z0-9]/g, '')
    .slice(0, 2)
    .toUpperCase() || 'PK';
  const hue = (Number(speciesId || 495) * 47) % 360;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40" viewBox="0 0 40 40"><rect x="2" y="2" width="36" height="36" rx="9" fill="hsl(${hue} 42% 18%)" stroke="hsl(${hue} 65% 58%)" stroke-width="1.5"/><circle cx="20" cy="20" r="10" fill="hsl(${hue} 55% 28%)" opacity="0.65"/><text x="20" y="24" text-anchor="middle" font-family="ui-monospace, monospace" font-size="11" font-weight="700" fill="#f4f4ff">${initials}</text></svg>`;
  const uri = `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
  if (GEN5_BADGE_CACHE.size > 200) {
    const oldest = GEN5_BADGE_CACHE.keys().next().value;
    if (oldest !== undefined) GEN5_BADGE_CACHE.delete(oldest);
  }
  GEN5_BADGE_CACHE.set(key, uri);
  return uri;
}
