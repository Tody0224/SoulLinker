/**
 * Script opcional para atualizar encontros e tipos do Pokémon Ultra Moon direto da PokéAPI.
 * Uso: npm run sync-pokeapi
 */
const fs = require("fs");
const path = require("path");

const ROUTES_FILE = path.join(__dirname, "..", "data", "routes_ultramoon.json");

function capitalize(str) {
  return str
    .split("-")
    .map((s) => s.charAt(0).toUpperCase() + s.slice(1))
    .join(" ");
}

async function fetchSpeciesTypes(speciesId) {
  try {
    const res = await fetch(`https://pokeapi.co/api/v2/pokemon/${speciesId}`);
    if (!res.ok) return ["Normal"];
    const data = await res.json();
    return data.types.map((t) => capitalize(t.type.name));
  } catch {
    return ["Normal"];
  }
}

async function main() {
  const raw = JSON.parse(fs.readFileSync(ROUTES_FILE, "utf-8"));
  const typeCache = new Map();

  for (const route of raw.routes) {
    if (!route.pokeapi_area) continue;
    const url = `https://pokeapi.co/api/v2/location-area/${route.pokeapi_area}`;
    console.log(`Consultando ${route.name} (${route.pokeapi_area})...`);

    try {
      const res = await fetch(url);
      if (!res.ok) {
        console.warn(`  [AVISO] Área não encontrada na PokéAPI: ${route.pokeapi_area}`);
        continue;
      }
      const areaData = await res.json();
      const umEncounters = [];

      for (const entry of areaData.pokemon_encounters || []) {
        const umVersion = (entry.version_details || []).find(
          (v) => v.version.name === "ultra-moon"
        );
        if (!umVersion) continue;

        const idMatch = entry.pokemon.url.match(/\/pokemon\/(\d+)\//);
        const speciesId = idMatch ? Number(idMatch[1]) : 0;
        if (!speciesId) continue;

        const bestDetail = umVersion.encounter_details[0] || {};
        const method = capitalize(bestDetail.method?.name || "wild");
        const rate = umVersion.max_chance || bestDetail.chance || 10;

        if (!typeCache.has(speciesId)) {
          typeCache.set(speciesId, await fetchSpeciesTypes(speciesId));
        }

        umEncounters.push({
          id: speciesId,
          name: capitalize(entry.pokemon.name),
          types: typeCache.get(speciesId),
          method,
          rate,
        });
      }

      if (umEncounters.length > 0) {
        umEncounters.sort((a, b) => b.rate - a.rate);
        route.encounters = umEncounters;
        console.log(`  [OK] ${umEncounters.length} encontros atualizados.`);
      }
    } catch (err) {
      console.error(`  [ERRO] ${route.name}:`, err.message);
    }
  }

  fs.writeFileSync(ROUTES_FILE, JSON.stringify(raw, null, 2), "utf-8");
  console.log("\nSincronização com a PokéAPI concluída!");
}

main();
