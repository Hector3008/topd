import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { proformaPdf, guiaAlmacenPdf, guiaRevisionPdf, limpiar, totalesDe } from "../src/pdf.js";

const p = {
  code: "DP-0000012", version: 2, estado: "orden_salida", creadaTs: new Date("2026-12-01T15:00:00Z"),
  emisor: { nombre: "Max Importaciones SAC", ruc: "20123456789", direccion: "Av. Ejemplo 123", telefono: "999 111 222" },
  cabecera: { cliente: "Pedalco SRL", ruc: "20555555551", entrega: "agencia", agencia: "Olva", destino: "Cajamarca", comprobante: "factura", formaPago: "deposito", vendedor: "Luis" },
  pagos: [{ forma: "deposito", monto: 100 }],
  lineas: [
    { id: "L1", cantidad: 20, descripcion: "bendix navara ñandú ✓", precioUnitario: 50, modelo: "LL-001", picking: { estado: "encontrado", sacados: [{ codigo: "ZM-1", descripcion: "bendix", cantidad: 12, piso: 2 }, { codigo: "ZM-2 rojo", descripcion: "bendix b", cantidad: 6, piso: 3, agregada: true }], taller: true, reconocido: "muestra", nota: "Revisar" } },
    { id: "L2", cantidad: 3, descripcion: "portadiodo alternador", precioUnitario: null, picking: { estado: "no_encontrado", sacados: [] } },
  ],
};

describe("pdf", () => {
  it("limpiar deja Latin-1 y cambia lo demás", () => {
    assert.equal(limpiar("ñandú  ✓\n x"), "ñandú ? x");
    assert.equal(limpiar(null), "");
  });
  it("totales: IGV 18 % incluido solo en factura y boleta", () => {
    const t = totalesDe(p.lineas, p.pagos, "factura");
    assert.equal(t.total, 1000); assert.equal(t.igv, 152.54); assert.equal(t.subtotal, 847.46); assert.equal(t.pagado, 100); assert.equal(t.sinPrecios, true);
    assert.equal(totalesDe(p.lineas, [], "proforma").igv, 0);
  });
  it("genera los tres PDF (cabecera %PDF y varias hojas si hacen falta)", async () => {
    const op = { L1: { opciones: [{ codigo: "ZM-1", descripcion: "bendix", ubicacion: "A-1 / P2", stockLV: 4, stockSJL: 1, equivalentes: "x" }], total: 3 }, L2: { opciones: [], total: 0 } };
    for (const b of [await proformaPdf(p), await guiaAlmacenPdf(p, op), await guiaRevisionPdf(p)]) {
      assert.equal(b.subarray(0, 5).toString(), "%PDF-");
      assert.ok(b.length > 1500);
      assert.equal((b.toString("latin1").match(/\/Type \/Page\b/g) ?? []).length, 1, "una sola hoja: sin hoja en blanco al final");
    }
    const largo = { ...p, lineas: Array.from({ length: 80 }, (_, i) => ({ id: `L${i}`, cantidad: 1, descripcion: `línea ${i}`, precioUnitario: 1, picking: { estado: "pendiente", sacados: [] } })) };
    const b = await proformaPdf(largo);
    assert.ok((b.toString("latin1").match(/\/Type \/Page\b/g) ?? []).length >= 2);
  });
});
