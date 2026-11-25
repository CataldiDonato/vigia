import { calibration } from '../lib/model-weights'

export function Methodology() {
  const m = calibration.metrics?.all
  return (
    <details className="rounded-xl border border-slate-200 bg-white p-4 text-sm text-slate-700 [&_p]:mb-2">
      <summary className="cursor-pointer font-semibold text-slate-900">Cómo se calcula y de dónde salen los datos</summary>
      <div className="mt-3 space-y-3">
        <div>
          <h3 className="font-semibold text-slate-900">Datos</h3>
          <ul className="list-disc space-y-1 pl-5">
            <li><strong>CABA:</strong> Mapa del Delito 2024-2025 (Ministerio de Seguridad GCBA). Cada hecho con ubicación, hora y tipo.</li>
            <li><strong>Todo el país:</strong> SNIC, el Sistema Nacional de Información Criminal (Ministerio de Seguridad de la Nación). Hechos denunciados por departamento, 2024-2025.</li>
            <li><strong>Calles y lugares:</strong> OpenStreetMap (bancos, cajeros, comercios, bares, paradas, escuelas, comisarías, etc.).</li>
            <li><strong>Ubicación y departamento:</strong> API Georef del Gobierno nacional.</li>
          </ul>
        </div>
        <div>
          <h3 className="font-semibold text-slate-900">Riesgo por cuadra</h3>
          <p>Con datos reales, cada hecho se reparte entre las cuadras cercanas con un kernel de 40 m. Sin datos georreferenciados, el riesgo se estima por la cercanía a lugares que concentran delito (teoría de "generadores y atractores" de Brantingham) y por el tipo de calle.</p>
          {m ? (
            <p>
              Los pesos de la estimación se ajustaron con los hechos reales de CABA y se validaron en {m.areas} barrios que no se usaron para el ajuste.
              Ahí, el 20 % de cuadras que el modelo marca como más riesgosas concentró el <strong>{m.captureTop20} %</strong> del delito real.
              Con los datos reales, ese techo es de {m.captureTop20Real} %, y al azar sería 20 % (correlación de rangos {m.spearman}).
            </p>
          ) : (
            <p>Pesos iniciales tomados de la literatura (todavía sin calibrar).</p>
          )}
        </div>
        <div>
          <h3 className="font-semibold text-slate-900">Cámaras</h3>
          <p>Las candidatas son las esquinas. Cada cámara ve a lo largo de las calles que salen de su esquina, en línea recta, hasta el alcance elegido, porque las fachadas cortan la visión. Se eligen con un algoritmo greedy de cobertura máxima, que garantiza al menos el 63 % del óptimo y da el orden de instalación.</p>
        </div>
        <div>
          <h3 className="font-semibold text-slate-900">Patrullajes</h3>
          <p>Se detectan los focos (picos de riesgo separados al menos 200 m), se reparten entre los móviles con k-means y cada móvil hace un circuito cerrado por calles reales desde la comisaría más cercana cargada en OSM.</p>
        </div>
        <div className="rounded-lg bg-slate-50 p-3 text-xs text-slate-600">
          <strong>Límites:</strong> los datos son de delitos denunciados, y donde se denuncia menos el problema real es mayor. OpenStreetMap puede estar incompleto en pueblos chicos. Es una herramienta de apoyo a la planificación: no reemplaza el conocimiento del territorio de la policía, el municipio y los vecinos.
        </div>
      </div>
    </details>
  )
}
