# Carteras

App web (instalable en el celular) para seguir carteras de inversión de **cualquier broker o banco**.
Cada usuario entra con email y contraseña, crea sus carteras y sube lo que le da su plataforma
(Excel, CSV, PDF o foto del resumen). La app lo lee, lo compara con lo que ya tenía y, después de
que el usuario confirma, actualiza la cartera con precios en vivo.

## Cómo funciona la lectura de documentos

1. **Lector genérico de planillas** (`src/lib/import/tabular.ts`): encuentra la fila de encabezados,
   reconoce las columnas por su nombre en español o inglés, entiende números `1.234,56` y `1,234.56`,
   fechas día/mes y mes/día, y decide si la hoja trae **tenencias**, **movimientos** o **lotes con costos**.
   No tiene nada específico de ningún broker.
2. **IA** (`src/lib/import/ai.ts`): si la planilla no se entiende, o es un PDF o una foto, la API de
   Claude la convierte al mismo formato.
3. **Formato canónico** (`src/lib/model.ts`): todo termina en posiciones + movimientos + efectivo.
4. **Reconciliación** (`src/lib/reconcile.ts`): antes de guardar compara con el corte anterior y
   pregunta lo que no cierra: splits, posiciones nuevas o cerradas, operaciones faltantes, efectivo
   que no cuadra.

## Puesta en marcha

1. **Supabase**: crear proyecto → SQL Editor → pegar `supabase/schema.sql` → Run.
   En Authentication → URL Configuration, poner como *Site URL* la dirección de Vercel.
2. **Vercel**: importar el repo y cargar las variables de `.env.example` en Settings → Environment Variables.
3. Abrir la app, crear la cuenta y la primera cartera, y subir los documentos.

## Desarrollo

```bash
npm install
cp .env.example .env.local   # completar
npm run dev
npx vitest run               # pruebas del lector y los cálculos
```

Los archivos reales de clientes para pruebas van en `tests/fixtures/private/` (está en `.gitignore`).

## Seguridad

- Cada tabla tiene seguridad por fila: un usuario solo puede leer y escribir sus propias carteras,
  y no puede colgar datos de una cartera ajena (probado en `supabase/schema.sql`).
- Los archivos originales van a un bucket privado, en una carpeta por usuario.
- Las claves secretas (service role, Anthropic, precios) solo viven en el servidor.
