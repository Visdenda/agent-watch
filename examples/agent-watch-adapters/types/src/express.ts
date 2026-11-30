/**
 * Express: the Node `(req, res, next)` shape as a user wires it.
 *
 * The point is the assignment, not the code: `app.use` takes Express's own
 * `RequestHandler`, so the probe must accept `Request` / `Response` / `NextFunction`
 * structurally. If it only accepted our internal aliases, every user would need a cast.
 */
import { nodeMiddleware } from "@visdenda/agent-watch/node";
import express from "express";

const app = express();
const probe = nodeMiddleware({ token: "vdc_type_fixture_token" });

app.use(probe);

app.get("/pricing", (_request, response) => {
  response.status(200).type("html").send("<!doctype html><title>Pricing</title>");
});

export { app };
