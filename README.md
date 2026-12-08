# Školní závady

Jednoduchý klient pro evidenci školních závad napsaný v HTML, CSS a JavaScriptu, bez frameworků a závislostí.

## Spuštění

Je potřeba Node.js 22+. V PowerShellu:

```powershell
cd C:\Users\danyl\Documents\WA
npm start
```

Otevřete http://127.0.0.1:5173. Instalace balíčků není nutná. Jiný port: `npm start -- --port 5174`. Zastavení: Ctrl+C.

Dále je potřeba **REST API od druhé dvojice**. Ve výchozím nastavení se klient připojuje na `http://localhost:3000/api/v1`. Adresu lze změnit v části „Nastavení“. Náš server v Node.js pouze poskytuje statické soubory a REST API neimplementuje.

## Chování

- Prohlížení seznamu, karet, vyhledávání a filtry jsou dostupné bez registrace.
- Pro nové hlášení je potřeba účet. Tlačítko „Nahlásit závadu“ nabídne přihlášení nebo registraci; po úspěšném přihlášení se otevře formulář.
- Registrace vytvoří běžného uživatele. Techniky jmenuje administrátor na straně API.
- Technik převezme hlášení do řešení a uzavře ho s popisem opravy; opětovné otevření vyžaduje vysvětlení.
- Pořadí oprav určuje naléhavost a doba čekání. Filtry a stránkování po 8 záznamech se počítají v prohlížeči.
- Fotografie ve formátu JPG/PNG/WebP do 5 MiB se odesílá spolu s hlášením na API.
- Pokud je API nedostupné, seznam se skryje a zobrazí se „Spojení se serverem nebylo navázáno“. K dispozici je tlačítko pro opětovné připojení.

Demo režim, horní statistické karty, IndexedDB ani zobrazení uložených hlášení při výpadku už neexistují. Stará demo data z předchozí verze aplikace se nepoužívají. Hlášení a fotografie ukládá API partnera; klient nevytváří žádné lokální databázové soubory.

## Účty a tokeny

API po přihlášení nebo registraci vydá **náhodný neprůhledný Bearer token**. Jde o návrh kontraktu, nikoli o již hotový server. Klient posílá původní token v hlavičce Authorization a ukládá ho do sessionStorage karty prohlížeče, zvlášť pro každou adresu API. Hesla se neukládají.

Na serveru se navrhuje ukládat pouze **hash tokenu** spolu s uživatelem a dobou platnosti. Token se generuje při přihlášení a nebere se v čitelné podobě z databáze. API předložený token zahashuje, najde relaci a ověří její platnost. Odhlášení relaci zruší. Jde o samostatnou entitu oddělenou od hashe hesla: heslo se ověřuje při přihlášení, token při následujících požadavcích. JWT se pro takový projekt nehodí. Doporučená navrhovaná délka relace je 1 hodina; konečnou hodnotu je třeba dohodnout s partnerem.

Veřejná hlášení vracejí pouze id a jméno autora či účastníků historie. E-mail, hashe hesel a tokenů se ve veřejných odpovědích nepředávají. Server je povinen ověřovat oprávnění u každého zápisu.

## Dokumentace

- [OpenAPI 3.0.3, kontrakt v1.1](docs/openapi.json).
- [Integrace a rozdělení odpovědností](docs/integration.md).
- [Mechanika a architektura](docs/architecture.md).
- [Návrh schématu SQLite pro partnera](docs/partner-schema.sql).

Kontrakt **zatím není odsouhlasen**. Skutečná integrace vyžaduje server druhé dvojice s veřejnými GET požadavky a registrací; adresa partnera nebyla poskytnuta. Dostupnost testovací náhrady nepotvrzuje spolupráci s jejich aplikací.

## Kontrola a struktura

`npm run check` kontroluje syntaxi JavaScriptu a základní strukturu OpenAPI.

`src/app.js` je rozhraní, `src/domain.js` pravidla a filtry, `src/api.js` HTTP klient, `src/styles.css` styly. Ve složce `scripts/` je statický server a kontrola, ve složce `docs/` dokumentace. Lokální repozitář Git je vytvořen; vzdálený repozitář dvojice je třeba přidat zvlášť.
