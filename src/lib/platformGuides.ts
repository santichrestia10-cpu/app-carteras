/**
 * Qué archivos pide cada plataforma y dónde se descargan.
 *
 * `url` de un archivo es un link directo a la pantalla de descarga y solo se
 * carga cuando la plataforma lo publica; si no, queda el link al portal y el
 * camino de menús (`where`). Los portales cambian: revisar estos textos cuando
 * un usuario avise que el menú ya no coincide.
 */
export type FileRole = "holdings" | "gains" | "history";

export interface GuideFile {
  role: FileRole;
  /** Nombre del reporte tal como lo llama la plataforma. */
  name: string;
  required?: boolean;
  /** Camino de menús para llegar a la descarga. */
  where?: string;
  /** Link directo a la pantalla de descarga (pide iniciar sesión). */
  url?: string;
  /** Cómo se llama el archivo descargado, para reconocerlo. */
  fileHint?: string;
}

export interface PlatformGuide {
  /** Nombre que se guarda en la cartera. */
  name: string;
  /** Otras formas de escribirla. */
  aliases?: string[];
  /** Portal donde se inicia sesión. */
  portal?: string;
  files: GuideFile[];
  note?: string;
}

export const GENERIC: GuideFile[] = [
  { role: "holdings", name: "Tenencias", required: true },
  { role: "gains", name: "Costos" },
  { role: "history", name: "Movimientos" },
];

export const GUIDES: PlatformGuide[] = [
  {
    name: "Interactive Brokers",
    aliases: ["ibkr", "interactive", "ib"],
    portal: "https://www.interactivebrokers.com/sso/resolver?action=ACCT_MGMT_MAIN",
    files: [{
      role: "holdings", name: "Extracto de actividad (Activity Statement)", required: true,
      url: "https://www.interactivebrokers.com/sso/resolver?action=RM_STATEMENTS&type=DEFAULT_ACTIVITY",
      where: "Performance & Reports → Statements → Activity → elegí el período → formato PDF → Download.",
      fileHint: "U1234567_fechas.pdf",
    }],
    note: "Con este solo archivo alcanza: trae tenencias, costos y movimientos. No hace falta el historial de transacciones.",
  },
  {
    name: "Pershing",
    aliases: ["netxinvestor", "netx", "bny pershing"],
    portal: "https://www.netxinvestor.com/",
    files: [
      { role: "holdings", name: "Holdings", required: true, where: "Portfolio → Holdings → Download (Excel).", fileHint: "Holdings….xlsx" },
      { role: "gains", name: "Unrealized Gain/Loss", where: "Portfolio → Unrealized Gain/Loss → Download (Excel).", fileHint: "UnrealizedGainLoss_mm_dd_aaaa.xlsx" },
      { role: "history", name: "History", where: "Portfolio → History → elegí el rango de fechas → Download (Excel).", fileHint: "History….xlsx" },
    ],
    note: "Si tenés más de una cuenta en NetXInvestor, elegí primero la cuenta de esta cartera.",
  },
  {
    name: "Charles Schwab",
    aliases: ["schwab"],
    portal: "https://client.schwab.com/",
    files: [
      { role: "holdings", name: "Positions", required: true, where: "Accounts → Positions → Export (arriba a la derecha). Ya trae los costos." },
      { role: "history", name: "Transaction History", where: "Accounts → Transaction History → rango de fechas → Export (CSV)." },
    ],
  },
  {
    name: "Fidelity",
    portal: "https://www.fidelity.com/",
    files: [
      { role: "holdings", name: "Positions", required: true, where: "Accounts & Trade → Portfolio → Positions → ícono de descarga (CSV). Ya trae los costos." },
      { role: "history", name: "Activity & Orders", where: "Accounts & Trade → Portfolio → Activity & Orders → rango de fechas → ícono de descarga." },
    ],
  },
  {
    name: "Inviu",
    portal: "https://www.inviu.com.ar/",
    files: [
      { role: "holdings", name: "Tenencias (Excel)", required: true, where: "Desde la web: Tenencias → Descargar. Ya trae los costos.", fileHint: "Tenencias-(cuenta)-(fecha).xlsx" },
      { role: "history", name: "Reporte de cuenta corriente (Excel o PDF)", where: "Desde la web: Portfolio → Reporte de cuenta corriente → Tipo: Liquidación, Cuenta corriente: Consolidada, Desde: la fecha de apertura de la cuenta (no la de este año), Hasta: hoy → Excel. Es el mejor: trae cantidades y precios de cada operación. Se lee en segundos, sin IA.", fileHint: "inviu-voucher-(fecha).xlsx" },
      { role: "history", name: "Comprobante de movimientos (PDF)", where: "Alternativa si no tenés el estado de cuenta: Movimientos → elegí desde la apertura de la cuenta hasta hoy → Descargar comprobante. También se lee en segundos, pero no trae cantidades.", fileHint: "inviu-comprobante-movimientos-(fecha).pdf" },
    ],
    note: "Con el estado de cuenta la app sabe cuántas unidades compraste y vendiste en cada operación. Con el comprobante de movimientos (sin cantidades) deduce qué vendiste completo comparando con las tenencias.",
  },
  {
    name: "Mercado Pago",
    aliases: ["mercadopago", "mercado fondo"],
    portal: "https://www.mercadopago.com.ar/balance/reports",
    files: [{
      role: "holdings", name: "Carta de saldos", required: true,
      url: "https://www.mercadopago.com.ar/balance/reports/balance_letter",
      where: "Reportes → Carta de saldos → elegí el período (un año o un trimestre) → descargar el PDF.",
      fileHint: "final_balance_(fecha).pdf",
    }],
    note: "La primera vez subí también la carta del cierre anterior, que trae el saldo inicial. Podés mezclar reportes anuales y trimestrales: lo que se repite se cuenta una sola vez.",
  },
  {
    name: "Binance",
    aliases: ["binance.com", "bnb"],
    portal: "https://www.binance.com/es-AR/my/wallet/account/main",
    files: [
      {
        role: "holdings", name: "Estado de cuenta (lo que tenés hoy)", required: true,
        where: "Solo desde la web: Billetera → Estado de cuenta → elegí el período (que termine ayer) y \"Todas\" las billeteras → exportá en PDF. Es el archivo que se llama AccountStatementPeriod_…pdf: subilo tal cual. Si no lo encontrás, también sirve una captura de Billetera → Resumen con la lista de tus activos.",
        fileHint: "el PDF AccountStatementPeriod_… (o una captura de tus saldos)",
      },
      {
        role: "history", name: "Historial de transacciones",
        url: "https://www.binance.com/es-AR/my/wallet/history/deposit-crypto",
        where: "Billetera → Historial de transacciones → ícono de exportar → \"Exportar registros de transacciones\" → Cuentas y monedas: Todas → rango de hasta 12 meses → Generar → Descargar. Subí el archivo tal cual: Excel, CSV o ZIP, sin descomprimir.",
        fileHint: "el Excel, CSV o ZIP del historial (en castellano o en inglés)",
      },
    ],
    note: "Con el estado de cuenta solo ya ves tu cartera. El historial suma compras, ventas, depósitos y rendimientos de Earn. Si Binance no te deja elegir todo el período de una vez, generá un archivo por tramo y subilos todos juntos. Lo que ya tenías antes del primer movimiento se toma como saldo inicial, no como ganancia.",
  },
  {
    name: "Cocos Capital",
    aliases: ["cocos"],
    portal: "https://app.cocos.capital/login",
    files: [
      { role: "holdings", name: "Portfolio (CSV)", required: true, where: "Solo desde la web: Portfolio → Descargar Portfolio (arriba a la derecha) → elegí la fecha → CSV." },
      { role: "history", name: "Actividad", where: "Solo desde la web: Actividad → rango de fechas → descargar." },
    ],
  },
  {
    name: "InvertirOnline",
    aliases: ["iol", "invertir online"],
    portal: "https://iol.invertironline.com/",
    files: [
      { role: "holdings", name: "Portafolio", required: true, where: "Mi Cuenta → Portafolio → exportar a Excel." },
      { role: "history", name: "Movimientos", where: "Mi Cuenta → Movimientos → rango de fechas → exportar a Excel." },
    ],
  },
  {
    name: "Balanz",
    portal: "https://balanz.com/",
    files: [
      { role: "holdings", name: "Tenencia", required: true, where: "Desde la web: Cartera / Tenencia → descargar (Excel)." },
      { role: "gains", name: "Resultados", where: "Desde la web: Resultados → descargar (Excel)." },
      { role: "history", name: "Movimientos", where: "Desde la web: Movimientos → rango de fechas → descargar (Excel)." },
    ],
  },
  {
    name: "Bull Market",
    aliases: ["bull market brokers", "bmb"],
    portal: "https://www.bullmarketbrokers.com/",
    files: [
      { role: "holdings", name: "Tenencia", required: true, where: "Mi cuenta → Tenencia → exportar a Excel." },
      { role: "history", name: "Cuenta corriente", where: "Mi cuenta → Cuenta corriente → rango de fechas → exportar a Excel." },
    ],
  },
  {
    name: "PPI",
    aliases: ["portfolio personal", "portfolio personal inversiones"],
    portal: "https://www.portfoliopersonal.com/",
    files: [
      { role: "holdings", name: "Tenencia", required: true, where: "Mi cuenta → Tenencia → descargar (Excel)." },
      { role: "history", name: "Movimientos", where: "Mi cuenta → Movimientos → rango de fechas → descargar (Excel)." },
    ],
  },
];

const norm = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

/** Busca la guía de una plataforma por nombre o alias. */
export function findGuide(platform: string | null | undefined): PlatformGuide | null {
  const p = norm(platform ?? "");
  if (p.length < 2) return null;
  return GUIDES.find((g) => [g.name, ...(g.aliases ?? [])].some((a) => norm(a) === p))
    ?? GUIDES.find((g) => [g.name, ...(g.aliases ?? [])].some((a) => norm(a).length > 2 && p.length > 2 && (p.includes(norm(a)) || norm(a).includes(p))))
    ?? null;
}

/** Plataformas que se ofrecen al crear una cartera. */
export const PLATFORM_NAMES = [...GUIDES.map((g) => g.name), "Banco"];
