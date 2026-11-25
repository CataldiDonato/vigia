# Vigía — cámaras y patrullajes con datos públicos de la Argentina

Escribís un pueblo, ciudad o dirección de la Argentina y Vigía:

1. Arma la red de calles real del área en un mapa 3D (OpenStreetMap + OpenFreeMap).
2. Calcula el **riesgo de cada cuadra**:
   - **CABA:** con los hechos reales del Mapa del Delito 2024-2025 (285 mil hechos con coordenadas, hora y tipo).
   - **Resto del país:** el nivel general sale del **SNIC por departamento (2024-2025)**. La distribución dentro
     de la ciudad se estima con un modelo de "lugares de riesgo" (bancos, cajeros, comercios, bares, paradas,
     escuelas, etc. de OSM) **calibrado contra los delitos reales de CABA** y validado en barrios que no se
     usaron para el ajuste.
   - **Datos propios:** un municipio puede subir su CSV de hechos (lat/lon); se procesa en el navegador.
3. Elige **dónde poner N cámaras**: cobertura máxima con visibilidad a lo largo de las calles desde cada
   esquina y orden de prioridad de instalación.
4. Arma **recorridos de patrullaje** por calles reales, desde la comisaría más cercana y por los focos.
5. Exporta CSV/GeoJSON e imprime.

## Correr

```bash
npm install
npm run dev          # http://localhost:5173
npm run build        # dist/ estático (Cloudflare Pages, Netlify, cualquier hosting estático)
```

Los datos procesados ya están en `public/data/` (caba.bin 2,3 MB, snic.json 240 KB).

## Regenerar datos

```bash
# bajar los crudos a data/raw/ (no se versionan)
curl -L -o data/raw/caba_delitos_2024.csv https://cdn.buenosaires.gob.ar/datosabiertos/datasets/ministerio-de-justicia-y-seguridad/delitos/delitos_2024.csv
curl -L -o data/raw/caba_delitos_2025.csv https://cdn.buenosaires.gob.ar/datosabiertos/datasets/ministerio-de-justicia-y-seguridad/delitos/delitos_2025.csv
curl -L -o data/raw/snic_departamentos_anual.csv https://cloud-snic.minseg.gob.ar/Bases/SNIC/snic-departamentos-anual.csv
npm run data         # genera public/data/caba.bin y public/data/snic.json
npm run calibrate    # baja 15 barrios de CABA de OSM (con caché) y reajusta src/lib/model-weights.json
```

## Arquitectura

- `src/lib/engine/` — motor puro (sin DOM), corre en un Web Worker y en Node:
  `network.ts` (grafo de calles y muestras cada 15 m), `risk.ts` (KDE / modelo de atractores),
  `cameras.ts` (visibilidad + greedy de cobertura máxima), `patrols.ts` (focos, k-means, Dijkstra, 2-opt),
  `analyze.ts` (orquestador + GeoJSON).
- `src/worker/analysis.worker.ts` — baja OSM (Overpass, con espejos y reintentos), carga CABA y corre el motor.
- `src/components/` — UI (React + Tailwind + MapLibre).
- `scripts/` — preparación de datos, calibración y prueba en Node (`npx tsx scripts/try.ts`).

## Fuentes

- Mapa del Delito, Ministerio de Seguridad GCBA — https://data.buenosaires.gob.ar/dataset/delitos
- SNIC, Dirección Nacional de Estadística Criminal — https://datos.gob.ar (snic-departamentos-anual)
- OpenStreetMap (ODbL) vía Overpass API; mapa base OpenFreeMap
- API Georef (localidades, direcciones, departamentos) — https://apis.datos.gob.ar/georef
