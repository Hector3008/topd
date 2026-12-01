import { useState } from "react";
import { mensajeDeError } from "./api.js";

// «Anular línea» con motivo (revisión): la línea sale del pedido y ya no se revisa. Pide confirmación escribiendo el motivo.
export default function AnularLinea({ descripcion, alAnular, etiqueta = "Anular esta línea", verbo = "Anular" }) {
  const [abierto, setAbierto] = useState(false);
  const [motivo, setMotivo] = useState("");
  const [error, setError] = useState("");
  const [enviando, setEnviando] = useState(false);

  async function confirmar() {
    setEnviando(true); setError("");
    try { await alAnular(motivo.trim()); setAbierto(false); setMotivo(""); }
    catch (e) { setError(mensajeDeError(e)); }
    finally { setEnviando(false); }
  }

  if (!abierto) return <button type="button" className="btn btn--peligro btn--ancho-m" onClick={() => setAbierto(true)}>{etiqueta}</button>;
  return (
    <div className="anular">
      <label>
        Motivo ({descripcion})
        <input type="text" className="nota" value={motivo} maxLength={200} autoFocus placeholder="Por qué se anula"
          onChange={(e) => setMotivo(e.target.value)} />
      </label>
      {error && <p className="aviso-error" role="alert">{error}</p>}
      <div className="botones">
        <button type="button" className="btn btn--peligro" disabled={enviando || motivo.trim().length < 3} onClick={confirmar}>
          {enviando ? "Guardando…" : verbo}
        </button>
        <button type="button" className="btn" disabled={enviando} onClick={() => { setAbierto(false); setError(""); }}>Cancelar</button>
      </div>
    </div>
  );
}
