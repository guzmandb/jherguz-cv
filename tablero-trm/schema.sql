-- Dos tablas: los datos limpios y la bitácora de cada corrida del ETL.
CREATE TABLE IF NOT EXISTS trm (
  fecha      TEXT PRIMARY KEY,   -- día en que rige la TRM (AAAA-MM-DD)
  valor      REAL NOT NULL,      -- pesos por dólar
  cargado_en TEXT NOT NULL       -- cuándo la guardó el proceso (UTC)
);

CREATE TABLE IF NOT EXISTS ingestas (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  corrida_en  TEXT NOT NULL,
  recibidas   INTEGER NOT NULL,
  guardadas   INTEGER NOT NULL,
  rechazadas  INTEGER NOT NULL,
  estado      TEXT NOT NULL      -- 'ok' o el mensaje de error
);
