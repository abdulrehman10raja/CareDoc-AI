import { z } from "zod";
import {
  SessionRequest,
  DocView,
  AdvanceRequest,
  ChatRequest,
  Evidence,
  Lang,
} from "../../contracts";
import {
  checkOrigin,
  config,
  cookie,
  failure,
  Fault,
  json,
  readToken,
  newToken,
  requireThat,
  send,
  upload,
} from "./core";
import { advance, chat, completed, translateDocument } from "./pipeline";
import type { Services } from "./ports";

type Op =
  "health" | "session" | "reset" | "upload" | "read" | "advance" | "chat" | "translate";
export async function handle(
  r: Request,
  op: Op,
  services: Services,
  id = "",
  env = process.env,
  account?: { cookieName: string; bind: (nonce: string) => string },
) {
  try {
    if (op !== "read" && op !== "health") checkOrigin(r);
    const secure =
      env.NODE_ENV === "production" ||
      env.VERCEL === "1" ||
      r.url.startsWith("https:");
    const token = readToken(r, account?.cookieName);
    const reset = () => {
      const response = send({ ok: true, data: { deleted: true } });
      response.headers.set("Set-Cookie", cookie("", 0, secure, account?.cookieName));
      return response;
    };
    if (op === "reset" && !token) return reset();
    if (op === "session") await json(r, SessionRequest);
    if (["read", "advance", "chat", "translate"].includes(op))
      requireThat(z.uuid().safeParse(id).success, "NOT_FOUND");
    const settings = config(env);
    const db = services.db;
    requireThat(db, "CONFIG_MISSING");
    if (op === "health") {
      try {
        requireThat(await db.ping(), "DB_UNAVAILABLE");
      } catch {
        throw new Fault("DB_UNAVAILABLE");
      }
      return send({ ok: true, data: { status: "ok" } });
    }
    const found = token ? await db.getSession(account ? account.bind(token) : token) : null;
    const session =
      found && Date.parse(found.expiresAt) > Date.now() ? found : null;
    if (op === "reset") {
      if (session) await db.deleteSession(session.id);
      return reset();
    }
    if (op === "session") {
      if (session)
        return send({
          ok: true,
          data: { expiresAt: z.iso.datetime().parse(session.expiresAt) },
        });
      const nonce = account ? newToken() : undefined;
      const created = await db.createSession(nonce && account ? account.bind(nonce) : undefined);
      const expiresAt = z.iso.datetime().parse(created.expiresAt);
      const expiry = Date.parse(expiresAt);
      requireThat(
        /^[a-f0-9]{64}$/.test(created.token) &&
          expiry > Date.now() &&
          expiry <= Date.now() + 3601000,
        "DB_UNAVAILABLE",
      );
      const response = send({ ok: true, data: { expiresAt } });
      response.headers.set("Set-Cookie", cookie(nonce ?? created.token, expiry, secure, account?.cookieName));
      return response;
    }
    requireThat(session, "NOT_FOUND");
    const owner = session.id;
    const limit = settings.MAX_DAILY_AI_CALLS;
    if (op === "upload") {
      const { data, metadata } = await upload(r, env);
      requireThat(services.parser, "CONFIG_MISSING");
      const start = Date.now();
      const parsed = await services.parser.parsePdf(data);
      requireThat(parsed.evidence.length, "NO_TEXT");
      requireThat(
        Number.isInteger(parsed.pageCount) &&
          parsed.pageCount <= 10 &&
          parsed.pageCount > 0 &&
          parsed.evidence.length <= 120,
        "DOCUMENT_TOO_COMPLEX",
      );
      const items = z.array(Evidence).parse(parsed.evidence);
      requireThat(
        new Set(items.map((x) => x.id)).size === items.length &&
          items.every((x) => x.page <= parsed.pageCount) &&
          items.reduce((sum, x) => sum + x.quote.length, 0) <= 40000,
        "DOCUMENT_TOO_COMPLEX",
      );
      const view = DocView.parse(
        await db.createDocument(owner, metadata, items, [
          completed("parse", start),
        ]),
      );
      requireThat(
        view.stage === "parsed" && view.version === 1,
        "INTERNAL_ERROR",
      );
      return send({ ok: true, data: view }, 201);
    }
    if (op === "translate") {
      const { language } = await json(r, z.strictObject({ language: Lang.refine((value) => value !== "en") }));
      const document = await db.getDocument(owner, id);
      requireThat(document?.view.id === id, "NOT_FOUND");
      requireThat(document.view.stage === "ready" && document.view.summary, "NOT_READY");
      return send({ ok: true, data: await translateDocument(services, db, limit, document.view.summary, language) });
    }
    if (op === "chat")
      return send({
        ok: true,
        data: await chat(
          services,
          db,
          limit,
          owner,
          id,
          await json(r, ChatRequest),
        ),
      });
    const view =
      op === "advance"
        ? await advance(
            services,
            db,
            limit,
            owner,
            id,
            (await json(r, AdvanceRequest)).expectedVersion,
          )
        : (await db.getDocument(owner, id))?.view;
    requireThat(view?.id === id, "NOT_FOUND");
    return send({ ok: true, data: DocView.parse(view) });
  } catch (e) {
    return failure(e);
  }
}
