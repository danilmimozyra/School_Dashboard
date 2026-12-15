# Školní závady — REST API

Serverová část projektu **Školní závady**: uživatelé, přihlášení, hlášení závad, fotografie a stavový automat opravy nad SQLite. API obsluhuje již hotový prohlížečový dashboard druhé dvojice; klient se kvůli němu nemusí měnit.

- **Kontrakt:** [`docs/openapi.json`](docs/openapi.json) — OpenAPI 3.0.3, verze **1.1.0** (navržená klientskou dvojicí). Za běhu také na `GET /api/v1/openapi.json`.
- **Návrh schématu:** [`docs/partner-schema.sql`](docs/partner-schema.sql). Skutečně použité schéma (s drobnými doplňky, viz níže) je v [`src/db/database.js`](src/db/database.js).
- **Stack:** Node.js 22.13+ (doporučeno 24), Express 5, vestavěné `node:sqlite`, Argon2id (`@node-rs/argon2`), `multer`, `sharp`.

## Spuštění

```bash
npm install
npm start
```

API běží na **`http://localhost:3000/api/v1`** — to je výchozí adresa klienta, takže v klientovi není nic potřeba nastavovat. Při prvním startu se samo vytvoří `data/skolni-zavady.sqlite` a `data/photos/`. Běžný start nikdy nemaže existující data.

Klient (`npm start` ve složce klienta) běží na `http://127.0.0.1:5173`; ten origin je v CORS povolen výchozím nastavením.

Pro vývoj s automatickým restartem: `npm run dev`.

## Vytvoření technika / administrátora

Veřejná registrace vytváří **vždy** roli `teacher`. Technika (`caretaker`) nebo administrátora (`admin`) vytvoří správce příkazem:

```bash
npm run create-staff -- --email technik@skola.cz --name "Jan Novák"                 # role caretaker
npm run create-staff -- --email admin@skola.cz --name "Eva Správcová" --role admin
npm run create-staff -- --email technik@skola.cz --role caretaker --update          # změna hesla/role
```

Heslo se zadává skrytě v terminálu (dvakrát). Pro neinteraktivní použití lze nastavit proměnnou `STAFF_PASSWORD`, např. v PowerShellu `$env:STAFF_PASSWORD="…"; npm run create-staff -- …`. Heslo se nikdy nepředává jako argument příkazu (zůstalo by v historii). `--update` zároveň odhlásí všechna dřívější přihlášení účtu.

Testovací přihlašovací údaje pro společnou ukázku si předejte mimo repozitář.

## Konfigurace

Proměnné prostředí, nebo soubor `.env` v kořeni projektu (vzor: [`.env.example`](.env.example)). Relativní cesty se počítají od složky projektu, ne od aktuálního adresáře.

| Proměnná | Výchozí | Význam |
| --- | --- | --- |
| `PORT` | `3000` | Port API |
| `HOST` | `localhost` | `localhost` = jen 127.0.0.1 a ::1; `0.0.0.0` = dostupné i z jiných strojů |
| `DATA_DIR` | `data` | Složka pro databázi a fotky |
| `DB_PATH` | `$DATA_DIR/skolni-zavady.sqlite` | Soubor SQLite |
| `PHOTO_DIR` | `$DATA_DIR/photos` | Složka fotografií |
| `CORS_ORIGINS` | `http://127.0.0.1:5173` | Povolené originy klienta, oddělené čárkou (`http://localhost:5173` je jiný origin!) |
| `SESSION_TTL_MINUTES` | `60` | Platnost přihlášení (pevná, bez prodlužování) |
| `AUTH_RATE_LIMIT_WINDOW_MINUTES` / `AUTH_RATE_LIMIT_MAX` | `15` / `20` | Limit pokusů o přihlášení a registraci z jedné IP (zvlášť pro každý endpoint) |
| `PUBLIC_API_BASE_URL` | prázdné | Volitelná absolutní adresa API pro odkazy na fotky |

**Data a zálohy:** vše trvalé je v `DATA_DIR` (databáze + fotky). Pro zálohu zastavte server a zkopírujte celou složku. Složka je v `.gitignore`.

## Endpointy

Cesty jsou relativní k `/api/v1`. Přesná těla a stavy viz OpenAPI.

| Metoda | Cesta | Přístup | Úspěch |
| --- | --- | --- | --- |
| GET | `/reports` | veřejný | 200 `{ items: Report[] }` — kompletní seznam (max. 2000), nejnovější první |
| GET | `/reports/{id}` | veřejný | 200 `{ report }` + hlavička `ETag: "<version>"` |
| POST | `/auth/register` | veřejný | 201 `{ accessToken, user }` |
| POST | `/auth/login` | veřejný | 200 `{ accessToken, user }` |
| GET | `/auth/me` | Bearer | 200 `{ user }` |
| POST | `/auth/logout` | Bearer | 204 bez těla |
| POST | `/reports` | přihlášený uživatel, `multipart/form-data` | 201 `{ report }` |
| PATCH | `/reports/{id}/status` | `caretaker`/`admin` + `If-Match: "<version>"` | 200 `{ report }` |
| GET | `/photos/{soubor}` | veřejný | obrázek se správným `Content-Type` |
| GET | `/health` | veřejný | 200 `{ status: "ok" }` |

Všechny chyby mají jednotný tvar `{ "error": { "code", "message", "fields"? } }`, zprávy jsou česky, `fields` používá skutečné názvy polí formuláře. Chyby nikdy neobsahují HTML, SQL ani stack trace (ty jdou jen do serverového logu). Log obsahuje pouze metodu, cestu, stav a dobu — nikdy hlavičky ani těla (hesla, tokeny).

## Netriviální mechanika: stavový automat opravy

| Z | Do | Pravidla |
| --- | --- | --- |
| `new` | `in_progress` | technik převezme závadu (`assignedTo` = on); poznámka nepovinná |
| `in_progress` | `resolved` | poznámka o opravě 5–1000 znaků (po oříznutí); `assignedTo` = kdo dokončil |
| `resolved` | `new` | důvod znovuotevření 5–1000 znaků; `assignedTo` = `null`, `openedAt` = teď |

- Jiné přechody (např. `new → resolved`, stejný stav) → **409**. Učitel nemůže měnit stav ani vlastní závady → **403**.
- Každý přechod: `version + 1`, nový `updatedAt`, nový záznam historie s přihlášeným aktérem a serverovým časem. `createdAt` a dosavadní historie se nemění; `openedAt` se mění jen při znovuotevření (od něj klient počítá SLA).
- **Optimistické zamykání:** klient posílá aktuální verzi v `If-Match` (s uvozovkami, např. `"3"`). Chybějící/neplatná hlavička → 400, zastaralá verze → **412**, neplatná poznámka → **422**. Kontrola verze, stavu, update i zápis historie probíhají v jedné transakci (`BEGIN IMMEDIATE`) a `UPDATE … WHERE version = ?`, takže ze dvou souběžných požadavků se stejnou verzí uspěje právě jeden.
- Historie je v databázi jen pro přidávání — triggery odmítnou `UPDATE` i `DELETE`.

Vytvoření závady je také jedna transakce: validace na serveru, autor z tokenu, `status=new`, `version=1`, `assignedTo=null`, `createdAt=openedAt=updatedAt`, první událost historie „Závada nahlášena.“. Pole `reporter`, `status`, `version`, data apod. poslaná klientem se ignorují. Když selže zápis do SQLite, uložená fotka se smaže.

## Fotografie

- Pole formuláře `photo`, nepovinné; prázdný `<input type=file>` = bez fotky.
- JPEG, PNG, WebP, max. **5 MiB** (5 242 880 B) → jinak **413**. Kontroluje se deklarovaný MIME, magické bajty **i** úplné dekódování obrázku → jinak **415** (SVG ani jiné soubory neprojdou).
- Obrázek se překóduje ve stejném formátu: tím se odstraní EXIF metadata (např. GPS poloha z telefonu) a použije se orientace.
- Uloží se pod náhodným jménem (`<32 hex>.<ext>`), jméno od uživatele se nikdy nepoužije.
- `photoUrl` je relativní k základu API, např. `photos/3f…a1.png` → `http://localhost:3000/api/v1/photos/3f…a1.png`. Fotky jsou veřejné (jako celý seznam), protože `<img>` neposílá `Authorization`; hlavní token se do odkazu nikdy nevkládá. Nenahrávejte fotky žáků ani osobní údaje.

## Přihlášení a bezpečnost

- Hesla: Argon2id (19 MiB, 2 iterace). Heslo se neořezává ani nemění; jméno a e-mail se ořezávají, e-mail se ukládá malými písmeny.
- Tokeny: 32 náhodných bajtů (base64url), vrací se jen při přihlášení/registraci. V databázi je jen SHA-256 hash, `user_id` a `expires_at`. Neplatný, odhlášený nebo prošlý token → 401; chybějící role → 403. Odhlášení ruší jen aktuální session.
- Login neprozrazuje, zda účet existuje (stejná odpověď i doba zpracování). Registrace s obsazeným e-mailem → 409.
- Veřejné odpovědi obsahují o uživatelích jen `{ id, name }`; e-mail a roli vrací jen `/auth/login`, `/auth/register`, `/auth/me`.
- CORS: allowlist, hlavičky i na chybových odpovědích, `Vary: Origin`, bez cookies a bez `Allow-Credentials`.
- Všechny SQL dotazy jsou parametrizované; `PRAGMA foreign_keys = ON`.

## Testy

```bash
npm test
```

43 integračních testů spouští skutečný server nad dočasnou SQLite a volají ho přes HTTP. Každá odpověď se navíc **validuje proti schématům z `docs/openapi.json`** (Ajv). Pokrývají celý seznam převzetí z handoffu: prázdný seznam bez uživatelů, registraci (role teacher, `role=admin` odmítnuto, duplicitní e-mail 409), login 401, 401/403, odhlášení a prošlou session, validaci polí i fotek (413/415, žádné osiřelé soubory), stahování fotky přes `photoUrl`, všechny přechody automatu včetně 409/412/422, souběžné požadavky, `openedAt` při znovuotevření, nepřítomnost e-mailů/hashů ve veřejných odpovědích, CORS (preflight i chyby), rate-limit 429, perzistenci po restartu, limit 2000 a CLI pro technika.

## Co je ověřeno a co ještě ne

- **Ověřeno:** HTTP kontrakt a byznys pravidla testy výše (Linux, Node 22).
- **Zbývá ověřit společně:** běh s klientem v prohlížeči podle scénáře „Společná ukázka“ z handoffu (registrace z dashboardu, vytvoření s fotkou, technik v druhém okně, znovuotevření, zastavení a znovuspuštění API). Klientský kód jsme neměli k dispozici, takže interpretace relativního `photoUrl` a chování klienta byly ověřeny jen podle kontraktu.

## Upřesnění a odchylky vůči kontraktu (k odsouhlasení s klientskou dvojicí)

Žádné pole ani endpoint nebyly přejmenovány. Upřesnění:

1. **Neznámá pole při registraci** (např. `role`) → 422 s `fields.<pole>` (kontrakt má `additionalProperties: false`).
2. **Chybný JSON / tělo, které není objekt** vrací 400 i na `/auth/register`, kde kontrakt 400 neuvádí.
3. **PATCH bez `note`** se pro `new → in_progress` bere jako prázdná poznámka (kontrakt `note` vyžaduje; klient ho stejně posílá).
4. **Limit 2000 závad:** po dosažení limitu vrací `POST /reports` **503** s kódem `REPORT_LIMIT_REACHED` a `GET /reports` by vrátil 503 `SNAPSHOT_LIMIT_EXCEEDED` místo tichého ořezání. Podle popisu 503 v kontraktu to klient zobrazí jako chybu spojení — pro školní objem nereálné, ale je potřeba o tom vědět.
5. **Navíc (zpětně kompatibilní):** hlavička `ETag: "<version>"` u detailu, vytvoření a změny stavu; endpointy `/health`, `/openapi.json`, `/photos/{soubor}`.
6. Ve `docs/openapi.json` je drobný nesoulad v textu: `listReports.summary` říká „authorized snapshot“, ale `security: []` i handoff říkají veřejný. Implementováno jako **veřejné**.
7. Schéma oproti návrhu přidává `sessions.created_at`, `ON DELETE CASCADE` u sessions, index `sessions_user` a triggery pro neměnnou historii. Veřejné JSON odpovědi to neovlivňuje.

## Struktura

```
src/
  server.js          spuštění HTTP serveru
  app.js             sestavení Express aplikace
  config.js          konfigurace z prostředí / .env
  db/database.js     SQLite, migrace (PRAGMA user_version), transakce
  middleware/        CORS, autentizace, jednotné chyby
  routes/            auth, reports, photos (HTTP vrstva)
  services/          byznys logika: auth, závady + stavový automat, fotky
  validation.js      sdílená validace
scripts/create-staff.js
test/                integrační testy + validace proti OpenAPI
docs/                openapi.json, partner-schema.sql
```
