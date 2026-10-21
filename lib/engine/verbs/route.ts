import { resolveModelRoute, formatModelRoute } from "../../ai/model-route.ts";
import type { VerbArgs, VerbHandler } from "../router.ts";

// The active model route. The route is more than a model id — the same
// checkpoint served at a different quantization, or with the reasoning
// budget changed, is a different measurement — and none of it is visible
// from the model id alone.
//
// The output is a block an operator pastes into a sweep report, so a
// sweep-to-sweep comparison names the route it ran against.
export const handle: VerbHandler = async (args: VerbArgs): Promise<number> => {
  const roleFlag = args.flags["role"];
  const role = typeof roleFlag === "string" && roleFlag.length > 0 ? roleFlag : undefined;

  const formatFlag = args.flags["format"];
  const isJson = formatFlag === "json";

  try {
    const route = await resolveModelRoute(role, args.cwd);
    if (isJson) {
      args.stdout.write(`${JSON.stringify(route, null, 2)}\n`);
    } else {
      args.stdout.write(`${formatModelRoute(route)}\n`);
    }
    return 0;
  } catch (err) {
    // An unconfigured endpoint is a refusal, not a crash: the operator needs
    // to know the route is not set, not a stack trace.
    args.stderr.write(
      `${JSON.stringify({
        kind: "refused",
        refusalCode: "MODEL_ROUTE_UNAVAILABLE",
        message: err instanceof Error ? err.message : String(err),
      })}\n`,
    );
    return 1;
  }
};
