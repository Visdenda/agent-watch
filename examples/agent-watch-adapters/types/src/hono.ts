/**
 * Hono: the `context + next()` shape. `app.use` expects Hono's `MiddlewareHandler`
 * (`(context, next) => Promise<Response | void>`), and the probe's `ContextLike`
 * only declares what it actually reads — this is the assignment that proves the
 * two agree without a cast.
 */
import { contextMiddleware } from "@visdenda/agent-watch/hono";
import { Hono } from "hono";

const app = new Hono();
const probe = contextMiddleware({ token: "vdc_type_fixture_token" });

app.use("*", probe);

app.get("/pricing", (context) => context.html("<!doctype html><title>Pricing</title>"));

export { app };
