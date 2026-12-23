import type { ModelMessage, UIMessage } from 'ai';
import { HTTPException } from 'hono/http-exception';

export type AgentFileKind = 'image' | 'pdf' | 'text';

/** Whether the agent reads files, and which kinds. Off by default: a file it cannot read costs tokens for nothing. */
export type AgentFilesSettings = { enabled?: boolean; types?: AgentFileKind[] };

/** What a conversation keeps of a file: its content only lives in the run it came in. */
export type AgentFileRef = { id: string; name: string; mediaType: string; size: number };

type FileContent = { name: string; mediaType: string; data: Buffer };

// 4 MB once in base64, under the 6 MB of a Lambda request.
const MAX_MESSAGE_BYTES = 3 * 1024 * 1024;
const MAX_TEXT_BYTES = 200 * 1024;
// What a run holds in memory, and sends again to the model at each step.
const MAX_RUN_BYTES = 20 * 1024 * 1024;
const MAX_DEPTH = 6;

const TEXT_TYPES = ['application/json', 'application/xml', 'application/yaml', 'application/x-yaml'];

export function fileKind(mediaType: string): AgentFileKind | null {
    if (mediaType.startsWith('image/')) return 'image';
    if (mediaType === 'application/pdf') return 'pdf';
    if (mediaType.startsWith('text/') || TEXT_TYPES.includes(mediaType)) return 'text';
    return null;
}

// Plain objects only, whatever their realm: a Date or a Buffer walked as an object would come out as {}.
const isRecord = (value: unknown): value is Record<string, any> =>
    Object.prototype.toString.call(value) === '[object Object]' && !(value instanceof Blob);

const isFileDataUri = (value: unknown): value is string =>
    typeof value === 'string' && value.startsWith('data:') && value.slice(0, 200).includes(';base64,');

const fromDataUri = (value: string) => ({
    mediaType: value.slice(5, value.indexOf(';')) || 'application/octet-stream',
    data: Buffer.from(value.slice(value.indexOf(',') + 1), 'base64'),
});

// Browsers and OSes often give no type to a .md, .csv or .yaml file.
const EXTENSION_TYPES = {
    md: 'text/markdown',
    markdown: 'text/markdown',
    csv: 'text/csv',
    txt: 'text/plain',
    json: 'application/json',
    xml: 'application/xml',
    yaml: 'application/yaml',
    yml: 'application/yaml',
    pdf: 'application/pdf',
    png: 'image/png',
    jpg: 'image/jpeg',
    jpeg: 'image/jpeg',
    webp: 'image/webp',
    gif: 'image/gif',
};

async function readFile(value: unknown): Promise<FileContent | null> {
    const file = await readFileContent(value);
    if (!file || (file.mediaType && file.mediaType !== 'application/octet-stream')) return file;
    return {
        ...file,
        mediaType: EXTENSION_TYPES[file.name.split('.').pop()?.toLowerCase()] ?? 'application/octet-stream',
    };
}

/**
 * Reads a file in the forms the app's actions take and give: a File, a data URI, `{ dataUri, mediaType }` (AI Gateway)
 * or `{ name, mimeType, base64 }`. Null for anything else.
 */
async function readFileContent(value: unknown): Promise<FileContent | null> {
    if (value instanceof Blob) {
        return {
            name: (value as File).name || '',
            mediaType: value.type || 'application/octet-stream',
            data: Buffer.from(await value.arrayBuffer()),
        };
    }
    if (isFileDataUri(value)) return { name: '', ...fromDataUri(value) };
    if (!isRecord(value)) return null;
    const name = typeof value.name === 'string' ? value.name : typeof value.filename === 'string' ? value.filename : '';
    if (isFileDataUri(value.dataUri)) {
        const parsed = fromDataUri(value.dataUri);
        return { name, mediaType: value.mediaType || value.mimeType || parsed.mediaType, data: parsed.data };
    }
    const mediaType = value.mimeType || value.mediaType || value.type;
    // A name is enough without a type: the type comes from its extension.
    if (typeof value.base64 === 'string' && (typeof mediaType === 'string' || name)) {
        const parsed = isFileDataUri(value.base64) ? fromDataUri(value.base64) : null;
        return {
            name,
            mediaType: mediaType || parsed?.mediaType || '',
            data: parsed?.data ?? Buffer.from(value.base64, 'base64'),
        };
    }
    return null;
}

const formatSize = (size: number) =>
    size >= 1024 * 1024 ? `${(size / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(size / 1024))} KB`;

const label = (ref: AgentFileRef) => `${ref.id}: ${ref.name}, ${ref.mediaType}, ${formatSize(ref.size)}`;

/** Checks the files sent with a message against the agent's settings, before the run opens the conversation. */
export async function readAttachments(values: unknown[] | undefined, settings: AgentFilesSettings | undefined) {
    if (!values?.length) return [];
    if (!settings?.enabled) throw new HTTPException(400, { message: 'This agent does not accept files' });
    const files: FileContent[] = [];
    for (const value of values) {
        const file = await readFile(value);
        if (!file)
            throw new HTTPException(400, {
                message: 'A file must be a File, a data URI or { name, mimeType, base64 }',
            });
        const kind = fileKind(file.mediaType);
        if (!kind || !settings.types?.includes(kind)) {
            throw new HTTPException(400, { message: `This agent does not accept ${file.mediaType} files` });
        }
        if (kind === 'text' && file.data.length > MAX_TEXT_BYTES) {
            throw new HTTPException(413, {
                message: `${file.name || 'A text file'} is over ${formatSize(MAX_TEXT_BYTES)}`,
            });
        }
        files.push(file);
    }
    if (files.reduce((total, file) => total + file.data.length, 0) > MAX_MESSAGE_BYTES) {
        throw new HTTPException(413, { message: `The files of a message are over ${formatSize(MAX_MESSAGE_BYTES)}` });
    }
    return files;
}

/** Ids go on across the conversation, so a file of an earlier turn is never mistaken for a new one. */
function lastFileNumber(history: UIMessage[]) {
    let last = 0;
    for (const match of JSON.stringify(history).matchAll(/\bfile_(\d+)\b/g)) last = Math.max(last, Number(match[1]));
    return last;
}

const isContent = (part: { type: string; text?: string }) =>
    part.type === 'file' || part.type === 'image' || !!part.text?.startsWith('<file ');

function withoutContent(message: ModelMessage): ModelMessage {
    if (message.role !== 'user' || typeof message.content === 'string' || !message.content.some(isContent)) {
        return message;
    }
    return { ...message, content: message.content.filter(part => !isContent(part as any)) };
}

/**
 * The files of a run: those sent with the message and those its tools return. The model knows each by an id it passes
 * to a tool's file input, and reads the content when the agent's settings accept its kind.
 */
export function createFileRegistry(settings: AgentFilesSettings | undefined, history: UIMessage[]) {
    const files = new Map<string, FileContent & { id: string }>();
    // The files each tool call returned, shown to the model right after its result, and its output as returned.
    const fromCalls = new Map<string, { ids: string[]; output: unknown }>();
    let next = lastFileNumber(history) + 1;
    let total = 0;

    // The files kept for the calls the chat had to approve: those calls run in this turn.
    for (const held of (history.at(-1)?.metadata as any)?.heldFiles ?? []) {
        const data = Buffer.from(held.base64, 'base64');
        files.set(held.id, { id: held.id, name: held.name, mediaType: held.mediaType, data });
        total += data.length;
    }

    const toRef = ({ id, name, mediaType, data }: FileContent & { id: string }): AgentFileRef => ({
        id,
        name,
        mediaType,
        size: data.length,
    });

    function add(file: FileContent) {
        const id = `file_${next++}`;
        const extension = file.mediaType.split('/')[1]?.split(/[+;]/)[0];
        const entry = { ...file, id, name: file.name || (extension ? `${id}.${extension}` : id) };
        if (total + file.data.length > MAX_RUN_BYTES) return { ref: toRef(entry), kept: false };
        total += file.data.length;
        files.set(id, entry);
        return { ref: toRef(entry), kept: true };
    }

    const readable = (file: FileContent) => {
        const kind = fileKind(file.mediaType);
        return (
            !!settings?.enabled &&
            !!kind &&
            !!settings.types?.includes(kind) &&
            (kind !== 'text' || file.data.length <= MAX_TEXT_BYTES)
        );
    };

    /** What the model reads of a file: its label, then its content when the agent reads that kind. */
    function modelParts(
        ref: AgentFileRef
    ): Array<{ type: 'text'; text: string } | { type: 'file'; data: string; mediaType: string; filename: string }> {
        const file = files.get(ref.id);
        if (!file)
            return [
                {
                    type: 'text',
                    text: `[${label(ref)}. No longer available: a file is only kept for the turn it came in]`,
                },
            ];
        if (!readable(file)) {
            return [
                {
                    type: 'text',
                    text: `[${label(ref)}. You cannot read this file: pass its id to a tool that takes a file]`,
                },
            ];
        }
        return [
            { type: 'text', text: `[${label(ref)}]` },
            fileKind(file.mediaType) === 'text'
                ? { type: 'text', text: `<file id="${file.id}">\n${file.data.toString('utf8')}\n</file>` }
                : { type: 'file', data: file.data.toString('base64'), mediaType: file.mediaType, filename: file.name },
        ];
    }

    function find(value: unknown) {
        const id = typeof value === 'string' ? value.match(/\bfile_\d+\b/)?.[0] : undefined;
        const file = id && files.get(id);
        if (!file) {
            throw new Error(
                `No file ${id ?? JSON.stringify(value)} in this turn: pass the id of a file of this turn, such as file_1`
            );
        }
        return file;
    }

    async function replaceFiles(value: unknown, found: string[], depth: number): Promise<unknown> {
        const file = await readFile(value);
        if (file) {
            const { ref, kept } = add(file);
            if (!kept) return `${label(ref)}. Too large to keep in this run`;
            found.push(ref.id);
            return label(ref);
        }
        if (depth >= MAX_DEPTH) return value;
        if (Array.isArray(value)) return Promise.all(value.map(item => replaceFiles(item, found, depth + 1)));
        if (!isRecord(value)) return value;
        const entries = await Promise.all(
            Object.entries(value).map(async ([key, item]) => [key, await replaceFiles(item, found, depth + 1)])
        );
        return Object.fromEntries(entries);
    }

    return {
        add: (file: FileContent) => add(file).ref,
        modelParts,

        /** A tool's output with each file in it replaced by its label: the model reads the content apart, the app gets the output as returned. */
        async fromToolOutput(output: unknown, toolCallId: string) {
            const found: string[] = [];
            const replaced = await replaceFiles(output, found, 0);
            if (found.length) fromCalls.set(toolCallId, { ids: found, output });
            return replaced;
        },

        /** The output a tool returned, files included, for the app. */
        originalOutput: (toolCallId: string, output: unknown) =>
            fromCalls.has(toolCallId) ? fromCalls.get(toolCallId).output : output,

        /** The file a tool's file input gets for the id the model sent. */
        resolve(value: unknown) {
            const file = find(value);
            return new File([new Uint8Array(file.data)], file.name, { type: file.mediaType });
        },

        /**
         * A call the chat has to approve runs in the next turn, once answered: the files its inputs name are kept with
         * the message until then.
         */
        holdForApprovals(messages: UIMessage[]) {
            const last = messages.at(-1);
            if (last?.role !== 'assistant') return;
            const ids = new Set(
                last.parts.flatMap((part: any) =>
                    part.state === 'approval-requested' ? (JSON.stringify(part.input).match(/\bfile_\d+\b/g) ?? []) : []
                )
            );
            let size = 0;
            const held = [...ids].flatMap(id => {
                const file = files.get(id);
                if (!file || (size += file.data.length) > MAX_MESSAGE_BYTES) return [];
                return [{ id, name: file.name, mediaType: file.mediaType, base64: file.data.toString('base64') }];
            });
            if (held.length) last.metadata = { ...(last.metadata as object), heldFiles: held };
        },

        /** Whether the agent reads files, and so gets read_file. */
        reads: !!settings?.enabled,

        /** read_file: shows the model a file again, after the result of the call, as a file a tool returns. */
        reread(value: unknown, toolCallId: string) {
            const file = find(value);
            if (!readable(file)) throw new Error(`You cannot read ${file.id}: pass its id to a tool that takes a file`);
            fromCalls.set(toolCallId, { ids: [file.id], output: label(toRef(file)) });
            return `${label(toRef(file))}. Shown below`;
        },

        /**
         * The messages of a step. The model sees a file's content once, at the step it comes in (the message for an
         * attached file, right after the result for a file a tool returns), then its label only: the content is not paid
         * again at every step, and read_file shows it again. A user message, since a tool result cannot hold a file with
         * every model (a PDF with Gemini 2.5).
         */
        forStep(messages: ModelMessage[], stepNumber: number): ModelMessage[] | undefined {
            if (!files.size) return undefined;
            const last = messages.at(-1);
            const ids =
                last?.role === 'tool'
                    ? last.content.flatMap(part =>
                          part.type === 'tool-result' ? (fromCalls.get(part.toolCallId)?.ids ?? []) : []
                      )
                    : [];
            const content = ids.flatMap(id => modelParts(toRef(files.get(id))));
            const seen = stepNumber ? messages.map(withoutContent) : messages;
            return content.some(isContent) ? [...seen, { role: 'user', content } as ModelMessage] : seen;
        },
    };
}

export type AgentFileRegistry = ReturnType<typeof createFileRegistry>;

/** A file of a message, as the conversation keeps it. */
export const toFilePart = (ref: AgentFileRef) => ({ type: 'data-file' as const, data: ref });
