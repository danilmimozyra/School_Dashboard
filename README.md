# Školní závady

Webová aplikace pro hlášení a sledování závad ve škole. Uživatel například nahlásí nefunkční projektor, uvede učebnu a přiloží fotografii. Technik závadu převezme, zaznamená opravu a označí ji jako vyřešenou.

Repozitář obsahuje obě části společného projektu:

| Část | Umístění | Technologie | Výchozí adresa |
| --- | --- | --- | --- |
| Klientský dashboard | kořen projektu, `src/` | HTML, CSS, JavaScript bez frameworku | `http://127.0.0.1:5173` |
| Partnerské REST API | `api/` | Express 5, SQLite, Argon2id, Multer, Sharp | `http://localhost:3000/api/v1` |

Klient komunikuje s API přes HTTP. Statický server klienta pouze poskytuje soubory webu; účty, hlášení, fotografie a ověřování oprávnění zajišťuje samostatný server v `api/`.

## Požadavky

- Node.js **22.13 nebo novější**, doporučená verze **24**.
- npm, který je součástí instalace Node.js.
- Dva terminály: jeden pro API, druhý pro klienta.

SQLite se používá přes vestavěný modul `node:sqlite`; samostatný databázový server ani ruční instalace SQLite nejsou potřeba.

## Spuštění aplikace

Následující příkazy předpokládají, že začínáte v kořeni tohoto repozitáře. V aktuálním umístění projektu je to `C:\Users\danyl\Documents\WA`.

### 1. REST API — první terminál

```powershell
cd api
npm ci
npm start
```

`npm ci` nainstaluje závislosti podle `api/package-lock.json`. Je potřeba při první instalaci nebo po změně závislostí; při dalších běžných spuštěních stačí ve složce `api` spustit `npm start`.

API běží na `http://localhost:3000/api/v1`. Při prvním startu automaticky vytvoří databázi a složku fotografií. Běžné spuštění existující data nemaže. Pro automatické restartování při vývoji lze místo `npm start` použít `npm run dev`.

Dostupnost serveru ověříte otevřením [kontroly stavu API](http://localhost:3000/api/v1/health). Očekávaná odpověď je:

```json
{ "status": "ok" }
```

### 2. Dashboard — druhý terminál

Z kořene repozitáře spusťte:

```powershell
npm start
```

Otevřete [dashboard](http://127.0.0.1:5173). Klient nemá externí závislosti, takže v kořeni projektu není nutné spouštět `npm install`.

Výchozí adresa API už odpovídá serveru v `api/`. Pokud byla dříve změněna v prohlížeči, otevřete „Nastavení“ a nastavte `http://localhost:3000/api/v1`.

Oba terminály nechte spuštěné. Příslušný server zastavíte pomocí `Ctrl+C`. Pro jiné číslo portu klienta lze použít `npm start -- --port 5174`; tento nový origin je pak potřeba povolit také v API.

## Používání a účty

- Seznam závad, vyhledávání, filtry a detail hlášení jsou veřejné.
- Pro vytvoření hlášení je potřeba registrace nebo přihlášení. Registrace vytvoří roli `teacher`.
- K nové závadě lze přiložit jednu fotografii JPEG, PNG nebo WebP do **5 MiB**.
- Přihlášený uživatel může zobrazit vlastní hlášení.
- Technik (`caretaker`) nebo administrátor (`admin`) může převzít závadu, uzavřít opravu nebo ji s vysvětlením znovu otevřít.
- Při nedostupnosti API klient skryje seznam a zobrazí zprávu „Spojení se serverem nebylo navázáno“. Po obnovení API použijte tlačítko opakovaného připojení.

Aplikace nepoužívá demorežim ani lokální databázi hlášení v prohlížeči. Nová databáze začíná bez hlášení a bez předem vytvořených účtů.

### Vytvoření technika nebo administrátora

Ve složce `api` spusťte:

```powershell
npm run create-staff -- --email technik@skola.cz --name "Jan Novák"
```

Výchozí role je `caretaker`. Pro administrátora:

```powershell
npm run create-staff -- --email admin@skola.cz --name "Eva Správcová" --role admin
```

Příkaz si v interaktivním terminálu dvakrát vyžádá heslo; jeho délka musí být 10–128 znaků. Veřejná registrace nepovoluje přidělení role technika ani administrátora.

Existující účet lze změnit přidáním `--update`; tato operace zároveň zruší jeho dosavadní přihlášení. Další možnosti CLI jsou popsané v [README serveru](api/README.md).

## Ukládání dat

Ve výchozí konfiguraci se na straně API používají:

| Cesta | Obsah |
| --- | --- |
| `api/data/skolni-zavady.sqlite` | Uživatelé, relace, závady a historie oprav |
| `api/data/photos/` | Nahrané fotografie pod náhodnými názvy |

Databáze a fotografie zůstávají zachované po restartu. Obrázky se neukládají jako součást JSON v prohlížeči: API vrací `photoUrl` a poskytuje soubor přes `/api/v1/photos/{soubor}`. Fotografie jsou stejně jako seznam závad veřejné; nenahrávejte fotografie žáků ani osobní údaje.

API kontroluje velikost, MIME typ, signaturu i dekódování fotografie. Obrázek znovu zakóduje a odstraní metadata EXIF. Při chybě zápisu do databáze odstraňuje přidružený soubor, aby nezůstal bez hlášení.

Pro zálohu při výchozích cestách zastavte API a zkopírujte celou složku `api/data/`. Při vlastních cestách zálohujte databázi i složku fotografií podle konfigurace. Data, `.env` a závislosti jsou v odpovídajících souborech `.gitignore`.

## Přihlášení a oprávnění

API ukládá hesla jako hashe **Argon2id**. Při registraci a přihlášení generuje náhodný **Bearer token** z 32 bajtů; v databázi ukládá pouze jeho SHA-256 hash a dobu platnosti. Výchozí platnost relace je **60 minut** a automaticky se neprodlužuje.

Klient ukládá token do `sessionStorage` aktuální karty a posílá jej v hlavičce `Authorization`. Heslo v prohlížečovém úložišti neuchovává. `localStorage` používá pro nastavení adresy API, nikoli pro hlášení. Odhlášení odvolá právě použitou serverovou relaci a odstraní lokální token.

API kontroluje oprávnění nezávisle na tom, která tlačítka klient zobrazuje. Chybějící nebo neplatná relace vrací 401, nedostatečná role 403. Veřejné reference autorů obsahují jen `id` a `name`, bez e-mailů, hesel a tokenů.

## Vlastní mechanika aplikace

### Stavový automat opravy

Povolené přechody jsou:

```text
new → in_progress → resolved → new
```

Dokončení opravy a opětovné otevření vyžadují vysvětlení o délce 5–1000 znaků. Každá změna přidá záznam historie a zvýší `version`. Při znovuotevření se zruší přiřazený technik a začne nový termín od `openedAt`; původní `createdAt` a historie zůstávají zachované.

Klient posílá aktuální verzi v hlavičce `If-Match`, například `"3"`. Server v transakci ověří verzi a provede změnu s historií. Zastaralá verze vrací **412**, nepovolený přechod **409**. Tím se brání tichému přepsání souběžných změn.

### Pořadí oprav

Klient zpracovává data z API a počítá prioritu podle naléhavosti a doby čekání. Cíle oprav jsou 168 hodin pro nízkou naléhavost, 72 pro běžnou, 24 pro vysokou a 4 pro havárii. S časem roste bodové ohodnocení; vyřešené závady se řadí na konec. Cíle jsou orientační, počítané v kalendářních hodinách.

Vyhledávání, filtry a stránkování po 8 záznamech probíhají v klientovi nad kompletním seznamem. Současná verze je určená pro nejvýše **2000 závad**; API při překročení limitu vrací chybu místo tichého zkrácení dat.

## Konfigurace API a CORS

API funguje i bez `.env` s výchozími hodnotami. Pro vlastní konfiguraci zkopírujte ve složce `api` soubor `.env.example` jako `.env` a upravte jej. Existující `.env` nepřepisujte. Po změně server restartujte.

| Proměnná | Výchozí hodnota | Účel |
| --- | --- | --- |
| `PORT` | `3000` | Port REST API |
| `HOST` | `localhost` | Výchozí poslech na lokálních adresách IPv4/IPv6 |
| `DATA_DIR` | `data` | Výchozí složka trvalých dat |
| `DB_PATH` | `data/skolni-zavady.sqlite` | Vlastní cesta databáze; jinak se odvozuje od `DATA_DIR` |
| `PHOTO_DIR` | `data/photos` | Vlastní složka fotografií; jinak se odvozuje od `DATA_DIR` |
| `CORS_ORIGINS` | `http://127.0.0.1:5173` | Povolené adresy klienta, oddělené čárkou |
| `SESSION_TTL_MINUTES` | `60` | Doba platnosti relace |
| `AUTH_RATE_LIMIT_WINDOW_MINUTES` | `15` | Délka okna pro omezení pokusů o přihlášení/registraci |
| `AUTH_RATE_LIMIT_MAX` | `20` | Počet pokusů v daném okně pro každý z těchto endpointů |
| `PUBLIC_API_BASE_URL` | prázdné | Volitelný absolutní základ API pro odkazy na fotografie |

Relativní datové cesty se vyhodnocují vůči složce `api/`, nikoli vůči kořeni celého repozitáře. Úplná konfigurace je v [api/.env.example](api/.env.example) a [serverovém README](api/README.md).

Otevření dashboardu přes `http://localhost:5173` místo `http://127.0.0.1:5173` mění origin. V takovém případě nastavte například:

```dotenv
CORS_ORIGINS=http://127.0.0.1:5173,http://localhost:5173
```

Pro skutečné požadavky ze Swagger Editoru přidejte do stejného seznamu `https://editor.swagger.io`. Pro pouhé prohlížení příkladů to potřeba není. CORS musí povolit server, ne rozšíření prohlížeče.

Pro běh API na jiném počítači je nutné upravit naslouchání a použít vhodnou veřejnou adresu. Současný klient přijímá vzdálené API pouze přes HTTPS; HTTP je povolené pro místní vývoj na localhost.

## Endpointy a dokumentace rozhraní

Cesty v tabulce jsou relativní k `/api/v1`:

| Metoda | Cesta | Přístup | Účel |
| --- | --- | --- | --- |
| GET | `/reports` | veřejný | Úplný seznam závad |
| GET | `/reports/{id}` | veřejný | Detail a historie závady |
| POST | `/auth/register` | veřejný | Registrace běžného účtu |
| POST | `/auth/login` | veřejný | Přihlášení a vydání tokenu |
| GET | `/auth/me` | Bearer | Vlastní profil |
| POST | `/auth/logout` | Bearer | Odvolání aktuální relace |
| POST | `/reports` | Bearer | Nové hlášení včetně nepovinného souboru `photo` |
| PATCH | `/reports/{id}/status` | technik/admin, `If-Match` | Změna stavu |
| GET | `/photos/{soubor}` | veřejný | Stažení fotografie |
| GET | `/health` | veřejný | Kontrola dostupnosti API |
| GET | `/openapi.json` | veřejný | Specifikace dodávaná serverem |

- [Dokumentace OpenAPI s vloženými příklady](docs/openapi.json) — dokumentace klientské části, kterou lze importovat do Swagger Editoru.
- [Specifikace přiložená k API](api/docs/openapi.json) — používají ji serverové testy; spuštěný server ji poskytuje na [localhost:3000/api/v1/openapi.json](http://localhost:3000/api/v1/openapi.json).
- [Návrh SQL schématu](api/docs/partner-schema.sql); skutečné migrace jsou v [api/src/db/database.js](api/src/db/database.js).
- [Podrobný popis API, ověření a odchylek od kontraktu](api/README.md).

Obě kopie OpenAPI jsou samostatné soubory a automaticky se nesynchronizují. Příklady v `docs/openapi.json` nejsou spuštěný mock server: bez backendu lze číst **Responses → Example Value**. Tlačítko **Try it out / Execute** posílá skutečné požadavky a vyžaduje spuštěné API.

## Kontroly a společné ověření

Integrační testy API spusťte po instalaci jeho závislostí ve složce `api`:

```powershell
npm test
```

Testy používají dočasnou SQLite a skutečné HTTP požadavky. Pokrývají účty a relace, oprávnění, validaci, fotografie, přechody stavů, konflikty verzí, CORS a zachování dat. Odpovědi kontrolují podle OpenAPI přiloženého k API.

Samotné testy serveru nenahrazují společné ověření v prohlížeči:

1. Spusťte oba servery a otevřete veřejný seznam bez přihlášení.
2. Zaregistrujte běžný účet a vytvořte hlášení s fotografií.
3. V jiné kartě nebo prohlížeči se přihlaste jako technik, převezměte závadu a dokončete opravu s vysvětlením.
4. Obnovte seznam v první kartě a zkontrolujte stav, fotografii a historii.
5. Závadu znovu otevřete a zkontrolujte zachovanou historii a nový termín.
6. Zastavte API a obnovte klienta: seznam se má skrýt a zobrazit chybu spojení.
7. Spusťte API znovu a ověřte, že se po opětovném připojení načtou uložená data.

Skript `scripts/check.mjs` v aktuální verzi repozitáře není přítomen, přestože na něj kořenový `package.json` stále odkazuje. Příkaz `npm run check` proto nyní není funkční. Pro kontrolu syntaxe klientských modulů lze použít například `node --check src/app.js`; ten neověřuje jejich chování v prohlížeči.

## Struktura repozitáře

```text
index.html                 vstupní stránka dashboardu
src/
  app.js                   rozhraní a obsluha událostí
  api.js                   HTTP klient, přihlášení a zpracování chyb
  domain.js                pravidla, validace, priorita a filtry
  styles.css               vzhled dashboardu
scripts/
  serve.mjs                statický server klienta
docs/
  openapi.json             dokumentace s ukázkovými odpověďmi
api/
  src/                     server, konfigurace, databáze, routy a služby
  scripts/create-staff.js  vytvoření technika nebo administrátora
  docs/                    specifikace API a návrh SQLite schématu
  test/                    integrační testy
  .env.example             vzor konfigurace
  package.json             závislosti a příkazy API
  README.md                podrobná serverová dokumentace
```
