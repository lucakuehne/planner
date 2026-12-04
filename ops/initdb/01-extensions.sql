-- Erweiterungen, die das Schema voraussetzt.
-- Laeuft nur beim erstmaligen Anlegen des Datenverzeichnisses.

-- gen_random_uuid() ist seit PostgreSQL 13 eingebaut, pgcrypto brauchen wir
-- fuer digest() beim Hashen von Einladungs- und Refresh-Token.
CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- citext: E-Mail-Adressen case-insensitive vergleichen, ohne lower() im Index.
CREATE EXTENSION IF NOT EXISTS citext;

-- btree_gist: Voraussetzung fuer EXCLUDE-Constraints auf Zeitbereichen
-- (Ueberschneidungspruefung auf Datenbankebene, falls spaeter gewuenscht).
CREATE EXTENSION IF NOT EXISTS btree_gist;

-- unaccent: Volltextsuche soll "Muller" auch bei "Müller" finden.
CREATE EXTENSION IF NOT EXISTS unaccent;
