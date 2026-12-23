import type { AgentChannel } from './storage.ts';

/** Who wrote a message in a chat app, as the app knows them: no app user is behind it. */
export type ChatAppAuthor = { id: string; name: string | null; email: string | null };

/** Where a message of a chat app comes from: the thread, who wrote it, and whether others read the answers. */
export type AgentChatApp = { thread: AgentChannel; author: ChatAppAuthor; label: string; direct: boolean };

/** What a run left to say in its thread: its answer, the calls waiting for an approval in it, or why it failed. */
export type ThreadAnswer = {
    conversationId: string | null;
    text: string;
    approvals: Array<{ approvalId: string; tool: string; input: unknown; why?: string }>;
    error?: string | null;
    /** The chat app user who may answer its approvals, when known. */
    askedBy?: string;
};

export const authorLabel = (author: Pick<ChatAppAuthor, 'id' | 'name' | 'email'>) =>
    `${author.name || author.id}${author.email ? ` (${author.email})` : ''}`;

/** The message as the agent reads it: who wrote it, after what was said before it in the thread, if anything. */
export function chatAppMessage(
    author: ChatAppAuthor,
    text: string,
    earlier: Array<{ author: Pick<ChatAppAuthor, 'id' | 'name' | 'email'>; text: string }> = []
) {
    const before = earlier.length
        ? [
              `Earlier in this thread:\n${earlier.map(message => `${authorLabel(message.author)}: ${message.text}`).join('\n')}`,
          ]
        : [];
    return [...before, `${authorLabel(author)}: ${text}`].join('\n\n');
}

/** Told to the model on each run from a chat app: it talks to people it knows by name only, maybe several. */
export function chatAppInstructions(chatApp: AgentChatApp) {
    const where = chatApp.direct
        ? `in a direct message in ${chatApp.label}`
        : `in a ${chatApp.label} thread where several people may write, and everyone in the channel reads your answers: never share there what only one person may see`;
    return `## Where you are\nYou are answering ${where}. Each message starts with who wrote it; nobody is signed in to the app. Keep answers short, without tables.`;
}
