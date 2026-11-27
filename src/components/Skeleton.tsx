/** Esqueleto que se muestra al instante mientras el servidor arma la pantalla. */
export default function Skeleton({ blocks = [120, 80, 80, 160] }: { blocks?: number[] }) {
  return (
    <main className="page" aria-busy="true" aria-label="Cargando">
      <div className="sk" style={{ height: 44, width: "60%" }} />
      {blocks.map((h, i) => <div key={i} className="sk" style={{ height: h }} />)}
    </main>
  );
}
