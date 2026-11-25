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

## ¿Funciona? (resultados medidos)

Prueba con el pasado en 15 barrios de CABA: 15 cámaras por barrio elegidas con los hechos de **2024**,
evaluadas con los hechos de **2025** (`npm run calibrate` regenera todo):

| Cómo se eligen las cámaras | % de hechos 2025 en su campo visual |
|---|---|
| Con datos reales de delito | **25,7 %** (2,5× el azar) |
| Con la estimación (sin datos), barrios no usados para calibrar | **18,7 %** (2,0× el azar) |
| En esquinas al azar | 10,4 % |

Donde OSM tiene pocos lugares cargados (ej. Villa Lugano) la estimación no supera al azar.

## Publicar (Cloudflare Pages)

1. `npm run build` → carpeta `dist/` (100 % estático, sin backend).
2. Cloudflare Pages → "Upload assets" con `dist/`, o conectar el repo con build `npm run build` y salida `dist`.
3. `public/_headers` ya define caché para `/data/*` y `/assets/*`.

Servicios externos que usa el navegador (todos gratis y sin clave): OpenFreeMap (mapa), Overpass (OSM),
API Georef. Si se usa en serio, conviene tener un Overpass propio o extractos pre-generados (ver abajo).

## Próximos pasos posibles

- **Overpass propio o extractos pre-generados** de las ciudades principales: hoy la primera carga de un
  área depende de servidores públicos (de 2 s a 60 s; después queda en caché del navegador 30 días).
- **Datos de otras provincias**: si Santa Fe, Córdoba o Mendoza publican hechos georreferenciados, se
  agregan como CABA (`scripts/build-caba.ts` sirve de molde).
- **Sentido de circulación** en los patrullajes (OSM `oneway`).
- **Cámaras existentes**: cargar las que ya hay para que el algoritmo sólo sume las que faltan.
- **Modelo de estimación no lineal** (árboles) — el lineal actual llega a 31 % de captura en el 20 %
  de cuadras más riesgosas vs 53 % de techo con datos reales.
