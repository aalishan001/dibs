// An error whose message is already written for the user.
export class Plain extends Error {
  act?: "connect" | "settings";
  constructor(message: string, act?: "connect" | "settings") {
    super(message);
    if (act) this.act = act;
  }
}
