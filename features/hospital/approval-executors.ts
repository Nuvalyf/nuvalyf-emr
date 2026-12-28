import "server-only";

// Loading this module registers what each approved request does
// (each service calls onApproved when it is imported).
import "./requests.service";
import "./discharge.service";
import "./stock.service";

export const APPROVAL_EXECUTORS_LOADED = true;
