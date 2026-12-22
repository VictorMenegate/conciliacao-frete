import { CLASSES } from '../core/conciliacao.ts'
import type { Db } from './db.ts'
export { semear } from './semente.ts'

export function criarTabelas(db: Db) {
  db.exec(`
CREATE TABLE IF NOT EXISTS transportadora (
  id INTEGER PRIMARY KEY, nome TEXT NOT NULL UNIQUE COLLATE NOCASE, cnpj TEXT NOT NULL, email TEXT NOT NULL,
  tolerancia_centavos INTEGER NOT NULL CHECK (tolerancia_centavos >= 0),
  tolerancia_bp INTEGER NOT NULL CHECK (tolerancia_bp BETWEEN 0 AND 10000),
  prazo_dias INTEGER NOT NULL CHECK (prazo_dias > 0)
);
CREATE TABLE IF NOT EXISTS tabela (
  id INTEGER PRIMARY KEY, transportadora_id INTEGER NOT NULL REFERENCES transportadora(id), vigencia TEXT NOT NULL,
  fator_cubagem INTEGER NOT NULL CHECK (fator_cubagem > 0), ad_valorem_bp INTEGER NOT NULL CHECK (ad_valorem_bp >= 0),
  gris_bp INTEGER NOT NULL CHECK (gris_bp >= 0), gris_minimo INTEGER NOT NULL CHECK (gris_minimo >= 0),
  pedagio INTEGER NOT NULL CHECK (pedagio >= 0), minimo INTEGER NOT NULL CHECK (minimo >= 0),
  reentrega_bp INTEGER NOT NULL CHECK (reentrega_bp >= 0),
  UNIQUE (transportadora_id, vigencia)
);
CREATE TABLE IF NOT EXISTS regiao (
  id INTEGER PRIMARY KEY, tabela_id INTEGER NOT NULL REFERENCES tabela(id) ON DELETE CASCADE, nome TEXT NOT NULL,
  cep_ini INTEGER NOT NULL, cep_fim INTEGER NOT NULL CHECK (cep_fim >= cep_ini),
  excedente_kg INTEGER NOT NULL CHECK (excedente_kg >= 0), UNIQUE (tabela_id, cep_ini, cep_fim)
);
CREATE TABLE IF NOT EXISTS preco (
  regiao_id INTEGER NOT NULL REFERENCES regiao(id) ON DELETE CASCADE, ate_g INTEGER NOT NULL CHECK (ate_g > 0),
  valor INTEGER NOT NULL CHECK (valor >= 0), PRIMARY KEY (regiao_id, ate_g)
) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS pedido (
  id INTEGER PRIMARY KEY, numero TEXT NOT NULL UNIQUE, nf TEXT NOT NULL UNIQUE, data TEXT NOT NULL, cep INTEGER NOT NULL, uf TEXT,
  transportadora_id INTEGER NOT NULL REFERENCES transportadora(id), valor INTEGER NOT NULL CHECK (valor > 0),
  peso_g INTEGER NOT NULL CHECK (peso_g > 0), cotado INTEGER NOT NULL CHECK (cotado >= 0),
  reentregas INTEGER NOT NULL DEFAULT 0 CHECK (reentregas BETWEEN 0 AND 9)
);
CREATE INDEX IF NOT EXISTS pedido_data ON pedido (data);
CREATE TABLE IF NOT EXISTS volume (
  id INTEGER PRIMARY KEY, pedido_id INTEGER NOT NULL REFERENCES pedido(id) ON DELETE CASCADE,
  quantidade INTEGER NOT NULL CHECK (quantidade > 0), c INTEGER NOT NULL, l INTEGER NOT NULL, a INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS volume_pedido ON volume (pedido_id);
CREATE TABLE IF NOT EXISTS fatura (
  id INTEGER PRIMARY KEY, transportadora_id INTEGER NOT NULL REFERENCES transportadora(id), numero TEXT NOT NULL COLLATE NOCASE,
  emissao TEXT NOT NULL, vencimento TEXT NOT NULL CHECK (vencimento >= emissao), UNIQUE (transportadora_id, numero)
);
CREATE TABLE IF NOT EXISTS linha (
  id INTEGER PRIMARY KEY, fatura_id INTEGER NOT NULL REFERENCES fatura(id) ON DELETE CASCADE, posicao INTEGER NOT NULL,
  cte TEXT NOT NULL, pedido_texto TEXT NOT NULL, nf TEXT NOT NULL, tipo TEXT NOT NULL CHECK (tipo IN ('entrega', 'reentrega')),
  peso_g INTEGER, cobrado INTEGER NOT NULL CHECK (cobrado > 0),
  pedido_id INTEGER REFERENCES pedido(id), tabela_id INTEGER REFERENCES tabela(id),
  classe TEXT NOT NULL CHECK (classe IN (${CLASSES.map((c) => `'${c}'`).join(', ')})),
  devido INTEGER NOT NULL, parte_peso INTEGER NOT NULL, parte_tabela INTEGER NOT NULL,
  motivo TEXT NOT NULL, pista TEXT, memoria TEXT,
  situacao TEXT NOT NULL CHECK (situacao IN ('ok', 'aberta', 'aceita', 'contestada')), aceite TEXT,
  UNIQUE (fatura_id, posicao), CHECK ((situacao = 'aceita') = (aceite IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS linha_pedido ON linha (pedido_id);
CREATE INDEX IF NOT EXISTS linha_situacao ON linha (situacao, fatura_id);
CREATE TABLE IF NOT EXISTS contestacao (
  id INTEGER PRIMARY KEY, fatura_id INTEGER NOT NULL REFERENCES fatura(id), protocolo TEXT NOT NULL UNIQUE,
  enviada_em TEXT NOT NULL, texto TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS contestacao_item (
  linha_id INTEGER PRIMARY KEY REFERENCES linha(id), contestacao_id INTEGER NOT NULL REFERENCES contestacao(id) ON DELETE CASCADE,
  valor INTEGER NOT NULL CHECK (valor > 0), aprovado INTEGER CHECK (aprovado BETWEEN 0 AND valor), respondido_em TEXT,
  CHECK ((aprovado IS NULL) = (respondido_em IS NULL))
);
CREATE INDEX IF NOT EXISTS item_contestacao ON contestacao_item (contestacao_id);
CREATE TABLE IF NOT EXISTS credito (
  id INTEGER PRIMARY KEY, contestacao_id INTEGER NOT NULL REFERENCES contestacao(id), valor INTEGER NOT NULL CHECK (valor > 0),
  data TEXT NOT NULL, referencia TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS credito_contestacao ON credito (contestacao_id);
`)
}
