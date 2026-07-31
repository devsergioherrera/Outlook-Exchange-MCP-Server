import EWS from "node-ews";

export interface EwsSettings {
  host: string; // https://correo.tuempresa.com/EWS/Exchange.asmx
  username: string; // solo el usuario, sin dominio (ej. "jperez")
  password: string;
}

const SOAP_HEADER = {
  "t:RequestServerVersion": {
    attributes: { Version: "Exchange2013" },
  },
};

export function makeEwsClient(settings: EwsSettings) {
  const ews = new (EWS as any)({
    host: settings.host,
    username: settings.username,
    password: settings.password,
    // auth omitido a proposito: node-ews usa NTLM por defecto cuando no se
    // especifica 'auth', que es el mecanismo de nuestro Exchange on-prem.
  });

  function run(operation: string, args: unknown): Promise<any> {
    return ews.run(operation, args, SOAP_HEADER);
  }

  return { run };
}

export function foldersOf(name: "inbox" | "calendar" | "sentitems" | "deleteditems") {
  return {
    DistinguishedFolderId: { attributes: { Id: name } },
  };
}

/** Extrae texto plano simple del cuerpo devuelto por EWS (que viene como { attributes, $value } o string). */
export function bodyText(body: any): string {
  if (!body) return "";
  if (typeof body === "string") return body;
  if (typeof body.$value === "string") return body.$value;
  return JSON.stringify(body);
}

/** node-ews/soap normaliza colecciones de 1 elemento como objeto plano, no array. Esto las fuerza a array. */
export function asArray<T>(value: T | T[] | undefined | null): T[] {
  if (value === undefined || value === null) return [];
  return Array.isArray(value) ? value : [value];
}
