// PDF de las proformas y las guías (pdfkit, sin navegador: corre igual en Render).
//   proformaPdf      → documento para el cliente, con precios, IGV y pagos (Creación y Bandeja).
//   guiaAlmacenPdf   → guía para buscar en el almacén: pedido y opciones del catálogo, sin precios (Creación y Almacén).
//   guiaRevisionPdf  → guía de revisión: lo pedido contra lo sacado por opción, para validar el despacho (Revisión y Bandeja).
// Solo recibe datos ya cargados: no toca la base ni valida permisos (eso lo hacen las rutas).
import PDFDocument from "pdfkit";

const TINTA = "#1c1f24";
const SUAVE = "#5a6270";
const LINEA = "#b8b4a8";
const FONDO = "#eeece4";
const ACENTO = "#1f5f4a";

const ENTREGAS = { tienda: "Tienda", agencia: "Agencia", local: "Local" };
const CANALES = { tienda: "Tienda", online: "Online", cartera: "Cartera" };
const COMPROBANTES = { factura: "Factura", boleta: "Boleta", proforma: "Proforma" };
const FORMAS_PAGO = { efectivo: "Caja / efectivo", deposito: "Depósito", transferencia: "Transferencia", transferencia_y_caja: "Transferencia y caja", tarjeta: "Tarjeta", credito: "Crédito" };
const ESTADOS_DOC = { borrador: "Borrador", cotizacion: "Cotización", orden_salida: "En almacén", orden_revision: "En revisión", cerrada: "Cerrada", descartado: "Descartada", rechazada: "Rechazada", vencida: "Vencida" };
const ESTADOS_PICKING = { pendiente: "Pendiente", buscando: "Buscando", encontrado: "Encontrado", no_encontrado: "No hay" };

/** Las fuentes estándar del PDF solo traen Latin-1: lo demás (emojis, flechas…) saldría roto, así que se cambia por «?». */
export function limpiar(s) {
  return String(s ?? "").replace(/\s+/g, " ").replace(/[^\x20-\x7E -ÿ–—‘’“”•…€]/g, "?").trim();
}
const dinero = (n) => (n == null || Number.isNaN(Number(n)) ? "" : (Math.round(Number(n) * 100) / 100).toFixed(2));
const soles = (n) => `S/ ${dinero(n) || "0.00"}`;
const dia = (f) => (f && /^\d{4}-\d{2}-\d{2}$/.test(f) ? f.split("-").reverse().join("/") : f || "");
const detalleLinea = (l) => ["modelo", "codMax", "proveedor", "familia"].map((k) => limpiar(l?.[k])).filter(Boolean).join(" · ");
const fechaDe = (cab, doc) => dia(cab?.fecha) || (doc?.creadaTs ? new Date(doc.creadaTs).toLocaleDateString("en-CA", { timeZone: "America/Lima" }).split("-").reverse().join("/") : "");

/** Totales como en la vista previa del front (IGV 18 % incluido solo en factura y boleta). */
export function totalesDe(lineas, pagos = [], comprobante = "") {
  const items = lineas.map((l) => {
    const cantidad = Number(l.cantidad) || 0;
    const precio = l.precioUnitario == null || String(l.precioUnitario).trim() === "" ? null : Number(l.precioUnitario) || 0;
    return { l, cantidad, precio, importe: precio == null ? null : Math.round(cantidad * precio * 100) / 100 };
  });
  const total = Math.round(items.reduce((s, it) => s + (it.importe ?? 0), 0) * 100) / 100;
  const conIgv = ["factura", "boleta"].includes(comprobante);
  const igv = conIgv ? Math.round((total - total / 1.18) * 100) / 100 : 0;
  const pagado = Math.round((pagos ?? []).reduce((s, p) => s + (Number(p.monto) || 0), 0) * 100) / 100;
  return { items, total, conIgv, igv, subtotal: Math.round((total - igv) * 100) / 100, pagado, sinPrecios: items.some((it) => it.precio == null) };
}

function abrir({ horizontal = false, titulo, autor = "topd" }) {
  const doc = new PDFDocument({ size: "A4", layout: horizontal ? "landscape" : "portrait", margin: 32, bufferPages: true, info: { Title: limpiar(titulo), Author: autor } });
  const trozos = [];
  doc.on("data", (t) => trozos.push(t));
  const listo = new Promise((ok, mal) => { doc.on("end", () => ok(Buffer.concat(trozos))); doc.on("error", mal); });
  return { doc, listo };
}

const ancho = (doc) => doc.page.width - doc.page.margins.left - doc.page.margins.right;
const fondo = (doc) => doc.page.height - doc.page.margins.bottom - 14; // deja sitio al pie

/** Pie con «Página n de m» y el código, en todas las hojas. */
function pies(doc, texto) {
  const { count, start } = doc.bufferedPageRange();
  for (let i = start; i < start + count; i++) {
    doc.switchToPage(i);
    const y = doc.page.height - doc.page.margins.bottom + 6;
    // El pie cae dentro del margen inferior: con ese margen activo, pdfkit abre una hoja nueva por cada texto (hojas en blanco al final).
    const margenInferior = doc.page.margins.bottom;
    doc.page.margins.bottom = 0;
    doc.font("Helvetica").fontSize(7.5).fillColor(SUAVE);
    doc.text(limpiar(texto), doc.page.margins.left, y, { width: ancho(doc) / 2, lineBreak: false });
    doc.text(`Página ${i - start + 1} de ${count}`, doc.page.margins.left + ancho(doc) / 2, y, { width: ancho(doc) / 2, align: "right", lineBreak: false });
    doc.page.margins.bottom = margenInferior;
  }
}

/**
 * Tabla con encabezado que se repite en cada hoja. cols: [{ t, w (peso), a }]. filas: [{ celdas: [texto | { t, negrita, color, caja }], fondo?, tachada? }].
 * Una celda `{ caja: true }` dibuja un cuadrito para marcar a mano.
 */
function tabla(doc, cols, filas, { tamano = 8.5, relleno = 3 } = {}) {
  const total = cols.reduce((s, c) => s + c.w, 0);
  const x0 = doc.page.margins.left;
  const anchos = cols.map((c) => (c.w / total) * ancho(doc));
  const xs = anchos.reduce((a, w, i) => (a.push(i ? a[i - 1] + anchos[i - 1] : x0), a), []);
  const textoDe = (c) => (typeof c === "object" && c !== null ? c.t : c);
  const alto = (celdas, negritaTodo) => Math.max(14, ...celdas.map((c, i) => {
    if (typeof c === "object" && c?.caja) return 14;
    doc.font(negritaTodo || c?.negrita ? "Helvetica-Bold" : "Helvetica").fontSize(tamano);
    return doc.heightOfString(limpiar(textoDe(c)) || " ", { width: anchos[i] - relleno * 2 }) + relleno * 2;
  }));
  const cabecera = () => {
    const h = alto(cols.map((c) => c.t), true);
    doc.rect(x0, doc.y, ancho(doc), h).fill(FONDO);
    const y = doc.y;
    cols.forEach((c, i) => {
      doc.font("Helvetica-Bold").fontSize(tamano).fillColor(TINTA).text(limpiar(c.t), xs[i] + relleno, y + relleno, { width: anchos[i] - relleno * 2, align: c.a ?? "left" });
    });
    doc.rect(x0, y, ancho(doc), h).lineWidth(0.5).strokeColor(LINEA).stroke();
    doc.y = y + h;
  };
  if (doc.y + 40 > fondo(doc)) doc.addPage();
  cabecera();
  for (const fila of filas) {
    const h = alto(fila.celdas);
    if (doc.y + h > fondo(doc)) { doc.addPage(); cabecera(); }
    const y = doc.y;
    if (fila.fondo) doc.rect(x0, y, ancho(doc), h).fill(fila.fondo);
    fila.celdas.forEach((c, i) => {
      if (typeof c === "object" && c?.caja) {
        doc.rect(xs[i] + anchos[i] / 2 - 5, y + 3, 10, 10).lineWidth(0.8).strokeColor(TINTA).stroke();
        return;
      }
      doc.font(c?.negrita ? "Helvetica-Bold" : "Helvetica").fontSize(tamano).fillColor(c?.color ?? (fila.tachada ? SUAVE : TINTA));
      doc.text(limpiar(textoDe(c)), xs[i] + relleno, y + relleno, { width: anchos[i] - relleno * 2, align: cols[i].a ?? "left" });
    });
    // marcos de la fila
    doc.lineWidth(0.4).strokeColor(LINEA);
    doc.rect(x0, y, ancho(doc), h).stroke();
    xs.slice(1).forEach((x) => doc.moveTo(x, y).lineTo(x, y + h).stroke());
    doc.y = y + h;
  }
  doc.x = x0;
}

function titulo(doc, texto, derecha) {
  const y = doc.y;
  doc.font("Helvetica-Bold").fontSize(15).fillColor(ACENTO).text(limpiar(texto), doc.page.margins.left, y, { width: ancho(doc) * 0.6, lineBreak: false });
  if (derecha) doc.font("Helvetica-Bold").fontSize(12).fillColor(TINTA).text(limpiar(derecha), doc.page.margins.left + ancho(doc) * 0.5, y + 2, { width: ancho(doc) * 0.5, align: "right", lineBreak: false });
  doc.y = y + 24;
  doc.moveTo(doc.page.margins.left, doc.y).lineTo(doc.page.margins.left + ancho(doc), doc.y).lineWidth(1).strokeColor(ACENTO).stroke();
  doc.y += 8;
}

/** Pares «Etiqueta: valor» en dos columnas. Se omiten los vacíos. */
function datos(doc, pares, columnas = 2) {
  const utiles = pares.filter(([, v]) => limpiar(v));
  const w = ancho(doc) / columnas;
  const x0 = doc.page.margins.left;
  let y = doc.y;
  for (let i = 0; i < utiles.length; i += columnas) {
    let h = 0;
    for (let c = 0; c < columnas && i + c < utiles.length; c++) {
      const [k, v] = utiles[i + c];
      doc.font("Helvetica-Bold").fontSize(8.5).fillColor(SUAVE).text(`${limpiar(k)}: `, x0 + c * w, y, { width: w - 8, continued: true });
      doc.font("Helvetica").fillColor(TINTA).text(limpiar(v));
      h = Math.max(h, doc.y - y);
    }
    y += h + 2;
  }
  doc.x = x0; doc.y = y + 4;
}

function cabeceraDatos(c = {}) {
  return [
    ["Cliente", c.cliente], ["RUC / DNI", c.ruc], ["Teléfono", c.telefono], ["E-mail", c.email], ["Dirección", c.direccion],
    ["Provincia", c.provincia], ["Ciudad", c.ciudad],
    ["Entrega", [ENTREGAS[c.entrega] ?? c.entrega, c.agencia].filter(Boolean).join(" · ")], ["Destino", c.destino],
    ["Canal de venta", CANALES[c.canalVenta] ?? c.canalVenta], ["Forma de pago", FORMAS_PAGO[c.formaPago] ?? c.formaPago],
    ["Comprobante", COMPROBANTES[c.comprobante] ?? c.comprobante], ["Atención", c.atencion], ["Vendedor", c.vendedor],
  ];
}

const numero = (p) => `${p.code}${p.version ? ` · v${p.version}` : ""}`;

/** Proforma para el cliente. `p` = { code, version, estado, cabecera, emisor, pagos, lineas } con las líneas ya sin las anuladas. */
export async function proformaPdf(p) {
  const c = p.cabecera ?? {};
  const { doc, listo } = abrir({ titulo: `Proforma ${p.code}` });
  const x0 = doc.page.margins.left;
  // emisor y número
  const yTop = doc.y;
  doc.font("Helvetica-Bold").fontSize(13).fillColor(TINTA).text(limpiar(p.emisor?.nombre) || "Proforma", x0, yTop, { width: ancho(doc) * 0.6 });
  doc.font("Helvetica").fontSize(8.5).fillColor(SUAVE);
  if (p.emisor?.ruc) doc.text(`RUC: ${limpiar(p.emisor.ruc)}`, x0, doc.y, { width: ancho(doc) * 0.6 });
  if (p.emisor?.direccion) doc.text(limpiar(p.emisor.direccion), x0, doc.y, { width: ancho(doc) * 0.6 });
  const contacto = [p.emisor?.telefono && `Tel: ${p.emisor.telefono}`, p.emisor?.email].filter(Boolean).join(" · ");
  if (contacto) doc.text(limpiar(contacto), x0, doc.y, { width: ancho(doc) * 0.6 });
  const yFin = doc.y;
  doc.font("Helvetica-Bold").fontSize(13).fillColor(ACENTO).text(limpiar(numero(p)), x0 + ancho(doc) * 0.55, yTop, { width: ancho(doc) * 0.45, align: "right" });
  doc.font("Helvetica").fontSize(8.5).fillColor(SUAVE).text(`Fecha: ${fechaDe(c, p)}`, x0 + ancho(doc) * 0.55, doc.y, { width: ancho(doc) * 0.45, align: "right" });
  if (["borrador", "cotizacion"].includes(p.estado)) doc.text(ESTADOS_DOC[p.estado], x0 + ancho(doc) * 0.55, doc.y, { width: ancho(doc) * 0.45, align: "right" });
  doc.y = Math.max(yFin, doc.y) + 8;
  doc.moveTo(x0, doc.y).lineTo(x0 + ancho(doc), doc.y).lineWidth(1).strokeColor(ACENTO).stroke();
  doc.y += 8;

  datos(doc, cabeceraDatos(c));
  doc.y += 4;

  const t = totalesDe(p.lineas, p.pagos, c.comprobante);
  tabla(doc, [{ t: "#", w: 4, a: "right" }, { t: "Descripción", w: 52 }, { t: "Cant.", w: 8, a: "right" }, { t: "P. unit.", w: 12, a: "right" }, { t: "Importe", w: 14, a: "right" }],
    t.items.map((it, i) => ({
      celdas: [String(i + 1), { t: [limpiar(it.l.descripcion), detalleLinea(it.l), limpiar(it.l.comentario)].filter(Boolean).join("\n") }, String(it.cantidad), it.precio == null ? "—" : dinero(it.precio), it.importe == null ? "—" : dinero(it.importe)],
    })), { tamano: 9 });

  // totales a la derecha
  doc.y += 8;
  const wT = 190;
  const xT = x0 + ancho(doc) - wT;
  const fila = (k, v, fuerte) => {
    if (doc.y + 18 > fondo(doc)) doc.addPage();
    const y = doc.y;
    doc.font(fuerte ? "Helvetica-Bold" : "Helvetica").fontSize(fuerte ? 11 : 9).fillColor(TINTA);
    doc.text(k, xT, y, { width: wT * 0.6, lineBreak: false });
    doc.text(v, xT + wT * 0.4, y, { width: wT * 0.6, align: "right", lineBreak: false });
    doc.y = y + (fuerte ? 16 : 13);
  };
  if (t.conIgv) { fila("Subtotal", soles(t.subtotal)); fila("IGV (18 % incluido)", soles(t.igv)); }
  fila("Importe total", soles(t.total), true);
  if (t.pagado) { fila("Pagado", soles(t.pagado)); fila("Saldo", soles(Math.max(0, Math.round((t.total - t.pagado) * 100) / 100))); }
  doc.x = x0;
  if (t.sinPrecios) doc.font("Helvetica-Oblique").fontSize(8).fillColor(SUAVE).text("Hay líneas sin precio: el total no las cuenta.", x0, doc.y + 2, { width: ancho(doc) });

  if ((p.pagos ?? []).length) {
    doc.y += 10;
    doc.font("Helvetica-Bold").fontSize(9).fillColor(TINTA).text("Pagos", x0, doc.y);
    for (const pg of p.pagos) {
      doc.font("Helvetica").fontSize(8.5).fillColor(TINTA).text(limpiar([FORMAS_PAGO[pg.forma] ?? pg.forma ?? pg.medio, pg.fecha && dia(pg.fecha), pg.referencia].filter(Boolean).join(" · ")) + `  ${soles(pg.monto)}`, x0, doc.y);
    }
  }
  doc.y += 12;
  if (doc.y + 40 > fondo(doc)) doc.addPage();
  doc.font("Helvetica").fontSize(8).fillColor(SUAVE).text("Condiciones: precios sujetos a cambio sin previo aviso.", x0, doc.y, { width: ancho(doc) });
  pies(doc, `${p.emisor?.nombre ? p.emisor.nombre + " · " : ""}${p.code}`);
  doc.end();
  return listo;
}

/**
 * Guía de almacén. `opciones`: { [lineaId]: { opciones: [...], total } } (lo que devuelve la guía del catálogo; las descartadas ya vienen fuera).
 * No lleva precios. Deja cuadros y espacio para marcar a mano.
 */
export async function guiaAlmacenPdf(p, opciones = {}) {
  const c = p.cabecera ?? {};
  const { doc, listo } = abrir({ titulo: `Guía de almacén ${p.code}`, horizontal: true });
  const x0 = doc.page.margins.left;
  titulo(doc, "GUÍA DE ALMACÉN", numero(p));
  datos(doc, [["Cliente", c.cliente], ["Vendedor", c.vendedor], ["Fecha", fechaDe(c, p)], ["Entrega", [ENTREGAS[c.entrega] ?? c.entrega, c.agencia, c.destino && `a ${c.destino}`].filter(Boolean).join(" · ")], ["Atención", c.atencion]], 3);
  if (p.devuelta?.motivo) doc.font("Helvetica-Bold").fontSize(9).fillColor("#b3261e").text(`Devuelto desde revisión: ${limpiar(p.devuelta.motivo)}`, x0, doc.y, { width: ancho(doc) });
  doc.y += 4;

  const filas = [];
  p.lineas.forEach((l, i) => {
    const r = opciones[l.id];
    const ops = r?.opciones ?? [];
    const base = [String(i + 1).padStart(3, "0"), { t: String(l.cantidad), negrita: true }, { t: [limpiar(l.descripcion), detalleLinea(l), limpiar(l.comentario)].filter(Boolean).join("\n"), negrita: false }];
    if (!ops.length) {
      filas.push({ fondo: "#f7f6f2", celdas: [...base, { t: r ? "Sin coincidencias en el catálogo" : "" }, "", "", "", "", "", { caja: true }, ""] });
      return;
    }
    ops.forEach((o, j) => {
      filas.push({
        fondo: j === 0 ? "#f7f6f2" : undefined,
        celdas: [j === 0 ? base[0] : "", j === 0 ? base[1] : "", j === 0 ? base[2] : "", { t: o.codigo, negrita: true }, [o.descripcion, o.familia, o.subfamilia].filter(Boolean).join(" / "), o.equivalentes ?? "", o.ubicacion ?? "", String(o.stockLV ?? ""), String(o.stockSJL ?? ""), { caja: true }, ""],
      });
    });
    if (r.total > ops.length) filas.push({ celdas: ["", "", "", { t: `y ${r.total - ops.length} opciones más: afina la descripción` }, "", "", "", "", "", "", ""], tachada: true });
  });
  tabla(doc, [
    { t: "Item", w: 4 }, { t: "Cant.", w: 4.5, a: "right" }, { t: "Pedido", w: 20 }, { t: "Código", w: 10 }, { t: "Descripción", w: 21 }, { t: "Equivalente", w: 12 },
    { t: "Ubicación", w: 9 }, { t: "LV", w: 3.5, a: "right" }, { t: "SJL", w: 3.5, a: "right" }, { t: "Sacó", w: 4, a: "center" }, { t: "Piso / cant.", w: 8 },
  ], filas.map((f) => ({ ...f, celdas: f.celdas.length === 9 ? [...f.celdas.slice(0, 7), "", "", f.celdas[7], f.celdas[8]] : f.celdas })), { tamano: 8 });
  pies(doc, `Guía de almacén · ${p.code}`);
  doc.end();
  return listo;
}

/** Guía de revisión: lo pedido contra lo sacado por opción. `p.lineas[i].picking` trae el avance del almacén. */
export async function guiaRevisionPdf(p) {
  const c = p.cabecera ?? {};
  const { doc, listo } = abrir({ titulo: `Guía de revisión ${p.code}`, horizontal: true });
  const x0 = doc.page.margins.left;
  titulo(doc, "GUÍA DE REVISIÓN", numero(p));
  datos(doc, [["Cliente", c.cliente], ["Vendedor", c.vendedor], ["Fecha", fechaDe(c, p)], ["Entrega", [ENTREGAS[c.entrega] ?? c.entrega, c.agencia, c.destino && `a ${c.destino}`].filter(Boolean).join(" · ")], ["Estado", ESTADOS_DOC[p.estado] ?? p.estado], ["Atención", c.atencion]], 3);
  doc.y += 4;

  const filas = [];
  p.lineas.forEach((l, i) => {
    const pk = l.picking ?? { estado: "pendiente", sacados: [] };
    const sacados = pk.sacados ?? [];
    const llevados = sacados.length ? sacados.reduce((s, x) => s + (Number(x.cantidad) || 0), 0) : (pk.estado === "encontrado" ? Number(pk.cantidadEncontrada ?? l.cantidad) || 0 : 0);
    const marcas = [pk.taller && "Pasó por taller", pk.reconocido && `Reconocido por ${pk.reconocido === "foto" ? "foto" : "muestra"}`, pk.nota && `Nota: ${pk.nota}`].filter(Boolean).join(" · ");
    const pedido = { t: [limpiar(l.descripcion), detalleLinea(l), limpiar(l.comentario)].filter(Boolean).join("\n") };
    const estado = { t: `${ESTADOS_PICKING[pk.estado] ?? pk.estado}${pk.estado === "encontrado" ? `\n${llevados} de ${l.cantidad}` : ""}`, negrita: true, color: pk.estado === "no_encontrado" ? "#b3261e" : (pk.estado === "encontrado" && llevados !== Number(l.cantidad) ? "#b4561b" : TINTA) };
    if (!sacados.length) {
      filas.push({ fondo: "#f7f6f2", celdas: [String(i + 1).padStart(3, "0"), { t: String(l.cantidad), negrita: true }, pedido, estado, { t: pk.estado === "encontrado" && pk.piso != null ? `Piso ${pk.piso}` : "" }, "", "", "", marcas, { caja: true }] });
      return;
    }
    sacados.forEach((x, j) => {
      filas.push({
        fondo: j === 0 ? "#f7f6f2" : undefined,
        celdas: [j === 0 ? String(i + 1).padStart(3, "0") : "", j === 0 ? { t: String(l.cantidad), negrita: true } : "", j === 0 ? pedido : "", j === 0 ? estado : "",
          { t: x.codigo + (x.agregada ? "  (agregada)" : ""), negrita: true }, x.descripcion ?? "", String(x.cantidad ?? ""), x.piso == null ? "" : String(x.piso), j === 0 ? marcas : "", { caja: true }],
      });
    });
  });
  tabla(doc, [
    { t: "Item", w: 4 }, { t: "Pedido", w: 5, a: "right" }, { t: "Descripción pedida", w: 22 }, { t: "Estado", w: 8 }, { t: "Código sacado", w: 11 }, { t: "Descripción sacada", w: 20 },
    { t: "Cant.", w: 4.5, a: "right" }, { t: "Piso", w: 4, a: "right" }, { t: "Observaciones", w: 17 }, { t: "OK", w: 4, a: "center" },
  ], filas, { tamano: 8 });
  doc.y += 14;
  if (doc.y + 40 > fondo(doc)) doc.addPage();
  doc.font("Helvetica").fontSize(9).fillColor(TINTA);
  const y = doc.y + 10;
  doc.moveTo(x0, y).lineTo(x0 + 200, y).lineWidth(0.6).strokeColor(TINTA).stroke();
  doc.text("Revisó", x0, y + 3, { width: 200, align: "center" });
  doc.moveTo(x0 + 260, y).lineTo(x0 + 460, y).stroke();
  doc.text("Despachó", x0 + 260, y + 3, { width: 200, align: "center" });
  pies(doc, `Guía de revisión · ${p.code}`);
  doc.end();
  return listo;
}
