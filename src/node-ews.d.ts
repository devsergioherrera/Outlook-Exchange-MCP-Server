declare module "node-ews" {
  export default class EWS {
    constructor(config: Record<string, unknown>);
    run(operation: string, args: unknown, soapHeader?: unknown): Promise<any>;
  }
}
