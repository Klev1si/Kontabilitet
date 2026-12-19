-- Kodet rezervë lexohen dhe shënohen si të përdorura gjatë kyçjes, para se të ketë kontekst përdoruesi
-- (si tabela users). Ruhet vetëm hash-i SHA-256 i kodit.
GRANT SELECT, INSERT, UPDATE, DELETE ON user_recovery_codes TO kontabilist_app;
