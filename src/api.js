import { isReport, isUser } from "./domain.js";

export class ApiError extends Error {
  // Creates an API error with status, code, and field validation details.
  constructor(message, status = 0, code = "NETWORK", fields = {}) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
    this.fields = fields;
  }
}
// Validates the API address and removes its trailing slash.
export function validateBaseUrl(value) {
  const url = new URL(value);
  if (
    !["http:", "https:"].includes(url.protocol) ||
    url.username ||
    url.password ||
    url.search ||
    url.hash
  )
    throw new Error(
      "Zadejte HTTP(S) adresu API bez hesla, parametrů a fragmentu.",
    );
  if (
    url.protocol === "http:" &&
    !["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)
  )
    throw new Error(
      "Vzdálené API musí používat HTTPS. Pro místní vývoj lze použít HTTP na localhost.",
    );
  return url.href.replace(/\/$/, "");
}
export class ApiRepository {
  // Sets up the API client and restores its saved session token.
  constructor(
    baseUrl,
    fetcher = globalThis.fetch.bind(globalThis),
    storage = globalThis.sessionStorage,
  ) {
    this.baseUrl = validateBaseUrl(baseUrl);
    this.fetcher = fetcher;
    this.storage = storage;
    this.tokenKey = `skolni-zavady-token:${this.baseUrl}`;
    this.token = storage.getItem(this.tokenKey);
  }
  // Sends an HTTP request with authentication, timeout, and error handling.
  async request(
    path,
    { method = "GET", body, headers = {}, auth = true } = {},
  ) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 10_000);
    try {
      const requestHeaders = { Accept: "application/json", ...headers };
      if (auth && this.token)
        requestHeaders.Authorization = `Bearer ${this.token}`;
      if (body && !(body instanceof FormData))
        requestHeaders["Content-Type"] = "application/json";
      const response = await this.fetcher(`${this.baseUrl}${path}`, {
        method,
        headers: requestHeaders,
        body:
          body instanceof FormData
            ? body
            : body
              ? JSON.stringify(body)
              : undefined,
        signal: controller.signal,
        credentials: "omit",
        cache: "no-store",
        redirect: "error",
      });
      if (response.status === 401 && auth) {
        this.token = null;
        this.storage.removeItem(this.tokenKey);
      }
      let payload;
      try {
        payload = response.status === 204 ? null : await response.json();
      } catch {
        throw new ApiError(
          "API vrátilo neplatný formát dat. Zkontrolujte adresu a kontrakt API.",
          response.status,
          "INVALID_RESPONSE",
        );
      }
      if (!response.ok) {
        const messages = {
          400: "Požadavek není platný.",
          401: "Přihlášení vypršelo nebo nejsou správné přihlašovací údaje.",
          403: "K této akci nemáte oprávnění.",
          404: "Záznam nebyl nalezen.",
          409: "Závada se mezitím změnila. Obnovte data.",
          412: "Závada se mezitím změnila. Obnovte data.",
          413: "Fotografie je příliš velká.",
          415: "Nepodporovaný formát fotografie.",
          422: "Zkontrolujte vyplněné údaje.",
          429: "Příliš mnoho požadavků. Po chvíli to zkuste znovu.",
        };
        throw new ApiError(
          messages[response.status] ||
            "Partnerské API je momentálně nedostupné. Zkuste to později.",
          response.status,
          payload?.error?.code || "API_ERROR",
          payload?.error?.fields || {},
        );
      }
      return payload;
    } catch (error) {
      if (error instanceof ApiError) throw error;
      throw new ApiError(
        controller.signal.aborted
          ? "API neodpovědělo do 10 sekund. Zkontrolujte připojení a zkuste to znovu."
          : "API nelze kontaktovat. Zkontrolujte připojení, adresu API a nastavení CORS.",
        0,
        controller.signal.aborted ? "TIMEOUT" : "NETWORK",
      );
    } finally {
      clearTimeout(timeout);
    }
  }
  // Loads the current user's profile, or returns null when no token exists.
  async currentUser() {
    if (!this.token) return null;
    const data = await this.request("/auth/me");
    if (!isUser(data?.user))
      throw new ApiError(
        "API vrátilo neplatný profil uživatele.",
        0,
        "INVALID_RESPONSE",
      );
    return data.user;
  }
  // Signs in and saves the session returned by the API.
  async login(email, password) {
    const data = await this.request("/auth/login", {
      method: "POST",
      body: { email, password },
      auth: false,
    });
    return this.acceptSession(data);
  }
  // Registers a user and saves their new session.
  async register(name, email, password) {
    try {
      const data = await this.request("/auth/register", {
        method: "POST",
        body: { name, email, password },
        auth: false,
      });
      return this.acceptSession(data);
    } catch (error) {
      if (error.status === 409)
        error.message = "Účet s tímto e-mailem již existuje. Přihlaste se.";
      throw error;
    }
  }
  // Validates a login response, stores its token, and returns the user.
  acceptSession(data) {
    if (
      typeof data?.accessToken !== "string" ||
      !data.accessToken ||
      !isUser(data.user)
    )
      throw new ApiError(
        "API vrátilo neplatnou odpověď přihlášení.",
        0,
        "INVALID_RESPONSE",
      );
    this.token = data.accessToken;
    this.storage.setItem(this.tokenKey, this.token);
    return data.user;
  }
  // Requests session revocation and always removes the local token.
  async logout() {
    try {
      if (this.token) await this.request("/auth/logout", { method: "POST" });
    } finally {
      this.token = null;
      this.storage.removeItem(this.tokenKey);
    }
  }
  // Validates and extracts a report from an API response.
  checkReport(data) {
    if (!isReport(data?.report))
      throw new ApiError(
        "API vrátilo neplatná data závady. Zkontrolujte kontrakt.",
        0,
        "INVALID_RESPONSE",
      );
    return data.report;
  }
  // Loads the public report list and checks its format and unique IDs.
  async list() {
    const data = await this.request("/reports", { auth: false });
    if (
      !Array.isArray(data?.items) ||
      data.items.length > 2000 ||
      !data.items.every(isReport) ||
      new Set(data.items.map((r) => r.id)).size !== data.items.length
    )
      throw new ApiError(
        "API vrátilo neplatný seznam závad. Zkontrolujte kontrakt (nejvýše 2000 záznamů, jedinečná ID).",
        0,
        "INVALID_RESPONSE",
      );
    return data.items;
  }
  // Loads a public report by its ID.
  async get(id) {
    return this.checkReport(
      await this.request(`/reports/${encodeURIComponent(id)}`, { auth: false }),
    );
  }
  // Submits a new report with an optional photo.
  async create(input, photo) {
    const body = new FormData();
    for (const [key, value] of Object.entries(input)) body.append(key, value);
    if (photo) body.append("photo", photo);
    return this.checkReport(
      await this.request("/reports", { method: "POST", body }),
    );
  }
  // Updates a report's status using its version to prevent conflicting changes.
  async changeStatus(report, status, note) {
    return this.checkReport(
      await this.request(`/reports/${encodeURIComponent(report.id)}/status`, {
        method: "PATCH",
        headers: { "If-Match": `"${report.version}"` },
        body: { status, note: note.trim() },
      }),
    );
  }
}
