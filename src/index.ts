#!/usr/bin/env node
import { existsSync, readFileSync } from "node:fs";
import { basename } from "node:path";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { config as loadDotenv } from "dotenv";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { makeEwsClient, foldersOf, bodyText, asArray } from "./ews-client.js";

// El proceso puede ser lanzado con cualquier cwd (ej. la carpeta del
// proyecto donde esté abierto Claude Code, o la carpeta donde alguien puso
// el .exe empaquetado), no la de este servidor. Por eso el .env se busca en
// varios candidatos en vez de asumir uno solo: junto al .exe (instalación
// empaquetada con Node SEA), junto al código fuente (desarrollo normal).
let __dirname: string;
try {
  __dirname = dirname(fileURLToPath(import.meta.url));
} catch {
  __dirname = dirname(process.execPath);
}
const envCandidates = [
  join(dirname(process.execPath), ".env"), // .exe empaquetado (Node SEA)
  join(__dirname, "..", ".env"), // dist/index.js en desarrollo
  join(__dirname, ".env"),
];
const envPath = envCandidates.find((p) => existsSync(p));
loadDotenv(envPath ? { path: envPath } : undefined);

const host = process.env.EWS_HOST;
const username = process.env.EWS_USERNAME;
const password = process.env.EWS_PASSWORD;

if (!host || !username || !password) {
  console.error(
    "Faltan variables de entorno: EWS_HOST, EWS_USERNAME, EWS_PASSWORD. " +
      "Copia .env.example a .env y complétalo (tú mismo, con tu usuario y contraseña de dominio)."
  );
  process.exit(1);
}

const client = makeEwsClient({ host, username, password });

const server = new McpServer({
  name: "ews-outlook-mcp",
  version: "0.1.0",
});

const ITEM_PROPS = {
  BaseShape: "IdOnly",
  AdditionalProperties: {
    FieldURI: [
      { attributes: { FieldURI: "item:Subject" } },
      { attributes: { FieldURI: "message:From" } },
      { attributes: { FieldURI: "item:DateTimeReceived" } },
      { attributes: { FieldURI: "message:IsRead" } },
    ],
  },
};

function extractItems(result: any): any[] {
  const items =
    result?.ResponseMessages?.FindItemResponseMessage?.RootFolder?.Items?.Message ??
    result?.ResponseMessages?.FindItemResponseMessage?.RootFolder?.Items?.CalendarItem;
  return asArray(items);
}

function summarizeMessage(m: any) {
  return {
    id: m?.ItemId?.attributes?.Id,
    changeKey: m?.ItemId?.attributes?.ChangeKey,
    subject: m?.Subject,
    from: m?.From?.Mailbox?.EmailAddress,
    receivedAt: m?.DateTimeReceived,
    isRead: m?.IsRead === "true" || m?.IsRead === true,
  };
}

server.registerTool(
  "ews_list_inbox",
  {
    title: "Listar bandeja de entrada",
    description:
      "Lista los mensajes más recientes de la bandeja de entrada (Inbox), del más nuevo al más viejo.",
    inputSchema: {
      limit: z.number().int().min(1).max(50).default(15).describe("Máximo de mensajes a devolver"),
      unreadOnly: z.boolean().default(false).describe("Si es true, solo devuelve mensajes no leídos"),
    },
    annotations: { readOnlyHint: true, openWorldHint: false },
  },
  async ({ limit, unreadOnly }) => {
    const args: any = {
      attributes: { Traversal: "Shallow" },
      ItemShape: ITEM_PROPS,
      IndexedPageItemView: {
        attributes: { MaxEntriesReturned: limit, Offset: 0, BasePoint: "Beginning" },
      },
      SortOrder: {
        FieldOrder: {
          attributes: { Order: "Descending" },
          FieldURI: { attributes: { FieldURI: "item:DateTimeReceived" } },
        },
      },
      ParentFolderIds: foldersOf("inbox"),
    };
    if (unreadOnly) {
      args.Restriction = {
        IsEqualTo: {
          FieldURI: { attributes: { FieldURI: "message:IsRead" } },
          FieldURIOrConstant: { Constant: { attributes: { Value: "false" } } },
        },
      };
    }

    const result = await client.run("FindItem", args);
    const items = extractItems(result).map(summarizeMessage);
    return {
      content: [{ type: "text", text: JSON.stringify(items, null, 2) }],
      structuredContent: { messages: items },
    };
  }
);

server.registerTool(
  "ews_search_inbox",
  {
    title: "Buscar en bandeja de entrada",
    description:
      "Busca mensajes en Inbox cuyo Asunto contenga el texto indicado (búsqueda simple por substring).",
    inputSchema: {
      query: z.string().min(1).describe("Texto a buscar en el asunto del correo"),
      limit: z.number().int().min(1).max(50).default(15),
    },
    annotations: { readOnlyHint: true, openWorldHint: false },
  },
  async ({ query, limit }) => {
    const args: any = {
      attributes: { Traversal: "Shallow" },
      ItemShape: ITEM_PROPS,
      IndexedPageItemView: {
        attributes: { MaxEntriesReturned: limit, Offset: 0, BasePoint: "Beginning" },
      },
      Restriction: {
        Contains: {
          attributes: { ContainmentMode: "Substring", ContainmentComparison: "IgnoreCase" },
          FieldURI: { attributes: { FieldURI: "item:Subject" } },
          Constant: { attributes: { Value: query } },
        },
      },
      ParentFolderIds: foldersOf("inbox"),
    };

    const result = await client.run("FindItem", args);
    const items = extractItems(result).map(summarizeMessage);
    return {
      content: [{ type: "text", text: JSON.stringify(items, null, 2) }],
      structuredContent: { messages: items },
    };
  }
);

server.registerTool(
  "ews_get_message",
  {
    title: "Obtener un correo completo",
    description:
      "Obtiene el contenido completo (cuerpo, remitente, destinatarios) de un mensaje dado su ItemId (obtenido de ews_list_inbox o ews_search_inbox).",
    inputSchema: {
      itemId: z.string().describe("ItemId del mensaje"),
    },
    annotations: { readOnlyHint: true, openWorldHint: false },
  },
  async ({ itemId }) => {
    const args: any = {
      ItemShape: { BaseShape: "AllProperties", BodyType: "Text" },
      ItemIds: { ItemId: { attributes: { Id: itemId } } },
    };
    const result = await client.run("GetItem", args);
    const m = result?.ResponseMessages?.GetItemResponseMessage?.Items?.Message;
    if (!m) {
      return {
        isError: true,
        content: [{ type: "text", text: `No se encontró el mensaje con id ${itemId}` }],
      };
    }
    const summary = {
      id: m?.ItemId?.attributes?.Id,
      changeKey: m?.ItemId?.attributes?.ChangeKey,
      subject: m?.Subject,
      from: m?.From?.Mailbox?.EmailAddress,
      to: asArray(m?.ToRecipients?.Mailbox).map((mb: any) => mb?.EmailAddress),
      receivedAt: m?.DateTimeReceived,
      isRead: m?.IsRead === "true" || m?.IsRead === true,
      body: bodyText(m?.Body),
    };
    return { content: [{ type: "text", text: JSON.stringify(summary, null, 2) }], structuredContent: summary };
  }
);

const FORMATO_CUERPO = z
  .enum(["texto", "html"])
  .default("texto")
  .describe(
    "Formato del cuerpo. Con 'html' se pueden usar negrita, cursiva, listas numeradas y con viñetas, encabezados y tablas; en ese caso 'body' debe ser HTML (ej. <p>, <strong>, <em>, <ol><li>, <table>). Con 'texto' se envía tal cual, sin formato."
  );

function cuerpoConFormato(body: string, formato: "texto" | "html") {
  return {
    attributes: { BodyType: formato === "html" ? "HTML" : "Text" },
    $value: body,
  };
}

server.registerTool(
  "ews_reply_message",
  {
    title: "Responder un correo",
    description:
      "Responde un correo existente (por ItemId) y lo envía inmediatamente. Usa replyAll=true para 'Responder a todos'.",
    inputSchema: {
      itemId: z.string().describe("ItemId del mensaje al que se responde"),
      body: z.string().min(1).describe("Cuerpo de la respuesta"),
      formato: FORMATO_CUERPO,
      replyAll: z.boolean().default(false),
    },
    annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
  },
  async ({ itemId, body, formato, replyAll }) => {
    const itemTag = replyAll ? "ReplyAllToItem" : "ReplyToItem";
    const args: any = {
      attributes: { MessageDisposition: "SendAndSaveCopy" },
      Items: {
        [itemTag]: {
          ReferenceItemId: { attributes: { Id: itemId } },
          NewBodyContent: cuerpoConFormato(body, formato),
        },
      },
    };
    await client.run("CreateItem", args);
    return { content: [{ type: "text", text: "Respuesta enviada." }] };
  }
);

server.registerTool(
  "ews_send_message",
  {
    title: "Enviar correo nuevo",
    description: "Redacta y envía un correo nuevo (no una respuesta).",
    inputSchema: {
      to: z.array(z.string()).min(1).describe("Correos destinatarios"),
      subject: z.string().min(1).describe("Asunto"),
      body: z.string().min(1).describe("Cuerpo del correo"),
      formato: FORMATO_CUERPO,
      cc: z.array(z.string()).optional().describe("Correos en copia"),
      attachmentPaths: z
        .array(z.string())
        .optional()
        .describe("Rutas absolutas en disco de archivos a adjuntar (ej. fotos)"),
    },
    annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
  },
  async ({ to, subject, body, formato, cc, attachmentPaths }) => {
    const message: any = {
      Subject: subject,
      Body: cuerpoConFormato(body, formato),
      ToRecipients: { Mailbox: to.map((email) => ({ EmailAddress: email })) },
    };
    if (cc && cc.length > 0) {
      message.CcRecipients = { Mailbox: cc.map((email) => ({ EmailAddress: email })) };
    }
    if (attachmentPaths && attachmentPaths.length > 0) {
      const attachments = attachmentPaths.map((filePath) => ({
        Name: basename(filePath),
        Content: readFileSync(filePath).toString("base64"),
      }));
      message.Attachments = { FileAttachment: attachments };
    }
    const args: any = {
      attributes: { MessageDisposition: "SendAndSaveCopy" },
      SavedItemFolderId: foldersOf("sentitems"),
      Items: { Message: message },
    };
    await client.run("CreateItem", args);
    return { content: [{ type: "text", text: "Correo enviado." }] };
  }
);

server.registerTool(
  "ews_move_message",
  {
    title: "Mover correo a otra carpeta",
    description: "Mueve un mensaje a otra carpeta del buzón (ej. archivar, mover a una carpeta de seguimiento).",
    inputSchema: {
      itemId: z.string().min(1).describe("ItemId del mensaje a mover"),
      folder: z
        .enum(["inbox", "sentitems", "deleteditems", "archive"])
        .describe("Carpeta destino (usa 'deleteditems' para archivar/borrar)"),
    },
    annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
  },
  async ({ itemId, folder }) => {
    const args: any = {
      ToFolderId: { DistinguishedFolderId: { attributes: { Id: folder === "archive" ? "archive" : folder } } },
      ItemIds: { ItemId: { attributes: { Id: itemId } } },
    };
    const result = await client.run("MoveItem", args);
    const moved = result?.ResponseMessages?.MoveItemResponseMessage?.Items?.Message;
    const summary = { id: moved?.ItemId?.attributes?.Id ?? itemId, movidoA: folder };
    return { content: [{ type: "text", text: JSON.stringify(summary, null, 2) }], structuredContent: summary };
  }
);

function calendarItemSummary(c: any) {
  return {
    id: c?.ItemId?.attributes?.Id,
    subject: c?.Subject,
    start: c?.Start,
    end: c?.End,
    location: c?.Location,
    organizer: c?.Organizer?.Mailbox?.EmailAddress,
  };
}

server.registerTool(
  "ews_list_calendar",
  {
    title: "Listar eventos de calendario",
    description:
      "Lista los eventos del calendario entre dos fechas (ISO 8601, ej. 2026-07-30T00:00:00-05:00).",
    inputSchema: {
      start: z.string().describe("Fecha/hora inicio en ISO 8601"),
      end: z.string().describe("Fecha/hora fin en ISO 8601"),
    },
    annotations: { readOnlyHint: true, openWorldHint: false },
  },
  async ({ start, end }) => {
    const args: any = {
      attributes: { Traversal: "Shallow" },
      ItemShape: { BaseShape: "AllProperties" },
      CalendarView: { attributes: { StartDate: start, EndDate: end } },
      ParentFolderIds: foldersOf("calendar"),
    };
    const result = await client.run("FindItem", args);
    const items = extractItems(result).map(calendarItemSummary);
    return {
      content: [{ type: "text", text: JSON.stringify(items, null, 2) }],
      structuredContent: { events: items },
    };
  }
);

server.registerTool(
  "ews_update_event",
  {
    title: "Reprogramar/editar un evento",
    description:
      "Cambia horario, asunto o lugar de un evento existente (UpdateItem). Solo actualiza los campos que pases.",
    inputSchema: {
      eventId: z.string().min(1).describe("Id del evento a editar"),
      start: z.string().optional().describe("Nueva fecha/hora inicio en ISO 8601"),
      end: z.string().optional().describe("Nueva fecha/hora fin en ISO 8601"),
      subject: z.string().optional().describe("Nuevo asunto"),
      location: z.string().optional().describe("Nuevo lugar"),
    },
    annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
  },
  async ({ eventId, start, end, subject, location }) => {
    const getResult = await client.run("GetItem", {
      ItemShape: { BaseShape: "IdOnly" },
      ItemIds: { ItemId: { attributes: { Id: eventId } } },
    });
    const existing = getResult?.ResponseMessages?.GetItemResponseMessage?.Items?.CalendarItem;
    if (!existing) {
      throw new Error(`No se encontró el evento con Id ${eventId}`);
    }
    const changeKey = existing.ItemId?.attributes?.ChangeKey;

    const setFields: any[] = [];
    if (start) {
      setFields.push({
        FieldURI: { attributes: { FieldURI: "calendar:Start" } },
        CalendarItem: { Start: start },
      });
    }
    if (end) {
      setFields.push({
        FieldURI: { attributes: { FieldURI: "calendar:End" } },
        CalendarItem: { End: end },
      });
    }
    if (subject) {
      setFields.push({
        FieldURI: { attributes: { FieldURI: "item:Subject" } },
        CalendarItem: { Subject: subject },
      });
    }
    if (location) {
      setFields.push({
        FieldURI: { attributes: { FieldURI: "calendar:Location" } },
        CalendarItem: { Location: location },
      });
    }
    if (setFields.length === 0) {
      throw new Error("Debes pasar al menos un campo a cambiar: start, end, subject o location");
    }

    const updateArgs: any = {
      attributes: {
        MessageDisposition: "SendOnlyToChanged",
        ConflictResolution: "AlwaysOverwrite",
        SendMeetingInvitationsOrCancellations: "SendOnlyToChanged",
      },
      ItemChanges: {
        ItemChange: {
          ItemId: { attributes: { Id: eventId, ChangeKey: changeKey } },
          Updates: { SetItemField: setFields },
        },
      },
    };

    const result = await client.run("UpdateItem", updateArgs);
    const updated = result?.ResponseMessages?.UpdateItemResponseMessage?.Items?.CalendarItem;
    const summary = { id: updated?.ItemId?.attributes?.Id ?? eventId, actualizado: true };
    return { content: [{ type: "text", text: JSON.stringify(summary, null, 2) }], structuredContent: summary };
  }
);

function respondToEvent(kind: "AcceptItem" | "DeclineItem" | "TentativelyAcceptItem") {
  return async ({ eventId, comment }: { eventId: string; comment?: string }) => {
    const responseItem: any = {
      ReferenceItemId: { attributes: { Id: eventId } },
    };
    if (comment) {
      responseItem.Body = { attributes: { BodyType: "Text" }, $value: comment };
    }
    const args: any = {
      attributes: { MessageDisposition: "SendAndSaveCopy" },
      Items: { [kind]: responseItem },
    };
    await client.run("CreateItem", args);
    return { content: [{ type: "text" as const, text: "Respuesta a la invitación enviada." }] };
  };
}

server.registerTool(
  "ews_accept_event",
  {
    title: "Aceptar invitación a reunión",
    description: "Acepta una invitación de reunión recibida (por ItemId del mensaje de invitación).",
    inputSchema: {
      eventId: z.string().min(1).describe("ItemId de la invitación/reunión a aceptar"),
      comment: z.string().optional().describe("Comentario opcional para el organizador"),
    },
    annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
  },
  respondToEvent("AcceptItem")
);

server.registerTool(
  "ews_decline_event",
  {
    title: "Rechazar invitación a reunión",
    description: "Rechaza una invitación de reunión recibida (por ItemId del mensaje de invitación).",
    inputSchema: {
      eventId: z.string().min(1).describe("ItemId de la invitación/reunión a rechazar"),
      comment: z.string().optional().describe("Comentario opcional para el organizador"),
    },
    annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
  },
  respondToEvent("DeclineItem")
);

server.registerTool(
  "ews_delete_event",
  {
    title: "Eliminar evento de calendario",
    description:
      "Elimina un evento del calendario (DeleteItem). Si tiene invitados, les envía cancelación por defecto.",
    inputSchema: {
      eventId: z.string().min(1).describe("Id del evento a eliminar"),
      notifyAttendees: z
        .boolean()
        .optional()
        .default(true)
        .describe("Si es true (default), envía cancelación a los invitados; si es false, elimina en silencio"),
    },
    annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: false },
  },
  async ({ eventId, notifyAttendees }) => {
    const args: any = {
      attributes: {
        DeleteType: "MoveToDeletedItems",
        SendMeetingCancellations: notifyAttendees ? "SendToAllAndSaveCopy" : "SendToNone",
      },
      ItemIds: { ItemId: { attributes: { Id: eventId } } },
    };
    await client.run("DeleteItem", args);
    const summary = { id: eventId, eliminado: true, cancelacionEnviada: !!notifyAttendees };
    return { content: [{ type: "text", text: JSON.stringify(summary, null, 2) }], structuredContent: summary };
  }
);

server.registerTool(
  "ews_add_attendee",
  {
    title: "Agregar invitado a un evento existente",
    description:
      "Agrega un asistente requerido a una reunión ya creada (UpdateItem) y le envía la invitación, sin tocar al resto de invitados.",
    inputSchema: {
      eventId: z.string().min(1).describe("Id del evento, devuelto por ews_create_event o ews_list_calendar"),
      attendeeEmail: z.string().min(3).describe("Correo del nuevo invitado"),
    },
    annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
  },
  async ({ eventId, attendeeEmail }) => {
    const getResult = await client.run("GetItem", {
      ItemShape: { BaseShape: "AllProperties" },
      ItemIds: { ItemId: { attributes: { Id: eventId } } },
    });
    const existing = getResult?.ResponseMessages?.GetItemResponseMessage?.Items?.CalendarItem;
    if (!existing) {
      throw new Error(`No se encontró el evento con Id ${eventId}`);
    }
    const changeKey = existing.ItemId?.attributes?.ChangeKey;
    const currentAttendees = asArray(existing.RequiredAttendees?.Attendee);
    const attendees = [...currentAttendees, { Mailbox: { EmailAddress: attendeeEmail } }];

    const updateArgs: any = {
      attributes: {
        MessageDisposition: "SendOnlyToChanged",
        ConflictResolution: "AlwaysOverwrite",
        SendMeetingInvitationsOrCancellations: "SendOnlyToChanged",
      },
      ItemChanges: {
        ItemChange: {
          ItemId: { attributes: { Id: eventId, ChangeKey: changeKey } },
          Updates: {
            SetItemField: {
              FieldURI: { attributes: { FieldURI: "calendar:RequiredAttendees" } },
              CalendarItem: { RequiredAttendees: { Attendee: attendees } },
            },
          },
        },
      },
    };

    const result = await client.run("UpdateItem", updateArgs);
    const updated = result?.ResponseMessages?.UpdateItemResponseMessage?.Items?.CalendarItem;
    const summary = {
      id: updated?.ItemId?.attributes?.Id ?? eventId,
      attendeeAgregado: attendeeEmail,
      totalAsistentes: attendees.length,
    };
    return { content: [{ type: "text", text: JSON.stringify(summary, null, 2) }], structuredContent: summary };
  }
);

server.registerTool(
  "ews_resolve_contact",
  {
    title: "Buscar contacto en la libreta de la empresa (GAL)",
    description:
      "Busca por nombre parcial en la Global Address List de Integral de Empaques (la libreta corporativa de Outlook) y devuelve coincidencias con su correo. Úsalo antes de invitar a alguien por nombre a una reunión, para confirmar el correo correcto.",
    inputSchema: {
      nombre: z.string().min(2).describe("Nombre o parte del nombre a buscar, ej. 'Felipe Castillo'"),
    },
    annotations: { readOnlyHint: true, openWorldHint: false },
  },
  async ({ nombre }) => {
    const args: any = {
      attributes: { ReturnFullContactData: true, SearchScope: "ActiveDirectory" },
      UnresolvedEntry: nombre,
    };

    const result = await client.run("ResolveNames", args);
    const resolutions = asArray(
      result?.ResponseMessages?.ResolveNamesResponseMessage?.ResolutionSet?.Resolution
    );
    const matches = resolutions.map((r: any) => ({
      nombre: r?.Mailbox?.Name,
      correo: r?.Mailbox?.EmailAddress,
      cargo: r?.Contact?.JobTitle,
      departamento: r?.Contact?.Department,
    }));
    return {
      content: [{ type: "text", text: JSON.stringify(matches, null, 2) }],
      structuredContent: { matches },
    };
  }
);

server.registerTool(
  "ews_create_event",
  {
    title: "Crear evento de calendario",
    description:
      "Crea un evento en el calendario (CreateItem CalendarItem). Si se pasan attendees, envía invitaciones de reunión.",
    inputSchema: {
      subject: z.string().min(1).describe("Asunto/título del evento"),
      start: z.string().describe("Fecha/hora inicio en ISO 8601, ej. 2027-08-03T14:30:00-05:00"),
      end: z.string().describe("Fecha/hora fin en ISO 8601, ej. 2027-08-03T15:30:00-05:00"),
      location: z.string().optional().describe("Lugar/sala de la reunión"),
      body: z.string().optional().describe("Descripción/agenda del evento, texto plano"),
      attendees: z
        .array(z.string())
        .optional()
        .describe("Correos de invitados requeridos; si se omite, el evento queda solo en tu calendario"),
    },
    annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
  },
  async ({ subject, start, end, location, body, attendees }) => {
    const hasAttendees = Array.isArray(attendees) && attendees.length > 0;
    const calendarItem: any = {
      Subject: subject,
      Start: start,
      End: end,
    };
    if (location) calendarItem.Location = location;
    if (body) calendarItem.Body = { attributes: { BodyType: "Text" }, $value: body };
    if (hasAttendees) {
      calendarItem.RequiredAttendees = {
        Attendee: attendees!.map((email) => ({ Mailbox: { EmailAddress: email } })),
      };
    }

    const args: any = {
      attributes: {
        SendMeetingInvitations: hasAttendees ? "SendToAllAndSaveCopy" : "SendToNone",
      },
      SavedItemFolderId: { DistinguishedFolderId: { attributes: { Id: "calendar" } } },
      Items: { CalendarItem: calendarItem },
    };

    const result = await client.run("CreateItem", args);
    const item = result?.ResponseMessages?.CreateItemResponseMessage?.Items?.CalendarItem;
    const summary = {
      id: item?.ItemId?.attributes?.Id,
      subject: item?.Subject ?? subject,
      start,
      end,
      location: location ?? null,
      attendeesInvited: hasAttendees ? attendees : [],
    };
    return { content: [{ type: "text", text: JSON.stringify(summary, null, 2) }], structuredContent: summary };
  }
);

server.registerTool(
  "ews_today_summary",
  {
    title: "Resumen del día",
    description:
      "Resumen rápido: cantidad de correos no leídos en Inbox + eventos de calendario de hoy.",
    inputSchema: {},
    annotations: { readOnlyHint: true, openWorldHint: false },
  },
  async () => {
    const now = new Date();
    const startOfDay = new Date(now.getFullYear(), now.getMonth(), now.getDate()).toISOString();
    const endOfDay = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1).toISOString();

    const unreadArgs: any = {
      attributes: { Traversal: "Shallow" },
      ItemShape: ITEM_PROPS,
      IndexedPageItemView: { attributes: { MaxEntriesReturned: 50, Offset: 0, BasePoint: "Beginning" } },
      Restriction: {
        IsEqualTo: {
          FieldURI: { attributes: { FieldURI: "message:IsRead" } },
          FieldURIOrConstant: { Constant: { attributes: { Value: "false" } } },
        },
      },
      ParentFolderIds: foldersOf("inbox"),
    };
    const calArgs: any = {
      attributes: { Traversal: "Shallow" },
      ItemShape: { BaseShape: "AllProperties" },
      CalendarView: { attributes: { StartDate: startOfDay, EndDate: endOfDay } },
      ParentFolderIds: foldersOf("calendar"),
    };

    const [unreadResult, calResult] = await Promise.all([
      client.run("FindItem", unreadArgs),
      client.run("FindItem", calArgs),
    ]);

    const unread = extractItems(unreadResult).map(summarizeMessage);
    const events = extractItems(calResult).map(calendarItemSummary);

    const summary = { unreadCount: unread.length, unread, eventsToday: events };
    return { content: [{ type: "text", text: JSON.stringify(summary, null, 2) }], structuredContent: summary };
  }
);

server.registerTool(
  "ews_forward_message",
  {
    title: "Reenviar un correo",
    description:
      "Reenvía un correo existente (por ItemId) a nuevos destinatarios, con un comentario opcional, y lo envía inmediatamente. Distinto de responder: el hilo original no lleva a los destinatarios anteriores salvo que los repitas en 'to'.",
    inputSchema: {
      itemId: z.string().min(1).describe("ItemId del mensaje a reenviar"),
      to: z.array(z.string()).min(1).describe("Correos destinatarios del reenvío"),
      comment: z.string().optional().describe("Comentario opcional que se agrega antes del mensaje original"),
      formato: FORMATO_CUERPO,
    },
    annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
  },
  async ({ itemId, to, comment, formato }) => {
    const forwardItem: any = {
      ReferenceItemId: { attributes: { Id: itemId } },
      ToRecipients: { Mailbox: to.map((email) => ({ EmailAddress: email })) },
    };
    if (comment) {
      forwardItem.NewBodyContent = cuerpoConFormato(comment, formato);
    }
    const args: any = {
      attributes: { MessageDisposition: "SendAndSaveCopy" },
      Items: { ForwardItem: forwardItem },
    };
    await client.run("CreateItem", args);
    const summary = { id: itemId, reenviadoA: to };
    return { content: [{ type: "text", text: JSON.stringify(summary, null, 2) }], structuredContent: summary };
  }
);

server.registerTool(
  "ews_flag_message",
  {
    title: "Marcar/desmarcar un correo para seguimiento",
    description:
      "Pone, quita o completa la bandera de seguimiento ('flag') de un correo, equivalente a la banderita de Outlook para marcar pendientes.",
    inputSchema: {
      itemId: z.string().min(1).describe("ItemId del mensaje a marcar"),
      status: z
        .enum(["flagged", "complete", "clear"])
        .default("flagged")
        .describe("'flagged' = marcar pendiente, 'complete' = marcar como resuelto, 'clear' = quitar la bandera"),
    },
    annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
  },
  async ({ itemId, status }) => {
    const flagStatus = status === "flagged" ? "Flagged" : status === "complete" ? "Complete" : "NotFlagged";
    const args: any = {
      attributes: { MessageDisposition: "SaveOnly", ConflictResolution: "AlwaysOverwrite" },
      ItemChanges: {
        ItemChange: {
          ItemId: { attributes: { Id: itemId } },
          Updates: {
            SetItemField: {
              FieldURI: { attributes: { FieldURI: "message:Flag" } },
              Message: { Flag: { FlagStatus: flagStatus } },
            },
          },
        },
      },
    };
    await client.run("UpdateItem", args);
    const summary = { id: itemId, flag: status };
    return { content: [{ type: "text", text: JSON.stringify(summary, null, 2) }], structuredContent: summary };
  }
);

server.registerTool(
  "ews_list_folders",
  {
    title: "Listar carpetas del buzón",
    description:
      "Lista las carpetas del buzón (Inbox, Archivo, y cualquier carpeta personalizada creada por el usuario), con su cantidad de correos no leídos. Úsalo antes de mover un correo a una carpeta que no sea una de las estándar (inbox/sentitems/deleteditems/archive).",
    inputSchema: {},
    annotations: { readOnlyHint: true, openWorldHint: false },
  },
  async () => {
    const args: any = {
      attributes: { Traversal: "Shallow" },
      FolderShape: {
        BaseShape: "Default",
        AdditionalProperties: {
          FieldURI: [
            { attributes: { FieldURI: "folder:DisplayName" } },
            { attributes: { FieldURI: "folder:UnreadCount" } },
            { attributes: { FieldURI: "folder:TotalCount" } },
          ],
        },
      },
      ParentFolderIds: { DistinguishedFolderId: { attributes: { Id: "msgfolderroot" } } },
    };
    const result = await client.run("FindFolder", args);
    const folders = asArray(result?.ResponseMessages?.FindFolderResponseMessage?.RootFolder?.Folders?.Folder);
    const summary = folders.map((f: any) => ({
      id: f?.FolderId?.attributes?.Id,
      nombre: f?.DisplayName,
      noLeidos: f?.UnreadCount != null ? Number(f.UnreadCount) : undefined,
      total: f?.TotalCount != null ? Number(f.TotalCount) : undefined,
    }));
    return { content: [{ type: "text", text: JSON.stringify(summary, null, 2) }], structuredContent: { folders: summary } };
  }
);

const transport = new StdioServerTransport();
await server.connect(transport);
