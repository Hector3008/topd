import { urlPdf } from "./api.js";

// Enlaces para bajar la proforma o las guías en PDF. Cada estación pide solo los que le tocan; el servidor vuelve a comprobar el permiso.
// El enlace es un GET normal (descarga con la sesión): en el teléfono se abre el PDF y se puede compartir o guardar.
export default function DescargasPdf({ code, items }) {
  return (
    <p className="descargas">
      {items.map(([estacion, hoja, texto]) => (
        <a key={`${estacion}-${hoja}`} className="btn" href={urlPdf(estacion, code, hoja)} download>⬇ {texto}</a>
      ))}
    </p>
  );
}
