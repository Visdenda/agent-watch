/**
 * Express 5 app: the Node `(req, res, next)` shape through `nodeMiddleware`.
 * Reports on the response `finish` event, so the probe carries the real status.
 */
import express from "express";
import { nodeMiddleware } from "@visdenda/agent-watch/node";

/**
 * @param {{ token: string, endpoint: string }} config
 */
export const createApp = ({ token, endpoint }) => {
  const app = express();
  app.use(nodeMiddleware({ token, endpoint }));

  app.get("/pricing", (_request, response) => {
    response.type("html").send("<!doctype html><title>Pricing</title>");
  });

  return app;
};
