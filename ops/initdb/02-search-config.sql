-- Volltextsuch-Konfiguration: deutsches Stemming plus Akzentfaltung.
-- Wird von der generierten tsvector-Spalte in search_documents benutzt.
-- Muss IMMUTABLE-tauglich sein, daher eine eigene benannte Konfiguration
-- statt eines Funktionsaufrufs in der Spaltendefinition.
CREATE TEXT SEARCH CONFIGURATION german_unaccent (COPY = german);

ALTER TEXT SEARCH CONFIGURATION german_unaccent
  ALTER MAPPING FOR hword, hword_part, word
  WITH unaccent, german_stem;
