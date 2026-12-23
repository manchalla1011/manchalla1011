import { describe, expect, it } from 'vitest';
import { captureBounded, createNodeBudget } from './boundedCapture';
import { createRedactor, getActionRedactions, redactDeep, REDACTED_VALUE } from './logRedaction';
import { encodeWorkflowLogEnvelope } from './workflowLogEnvelope';

const capture = (value: unknown, options = {}) =>
    captureBounded(value, { maxBytes: 64 * 1024, budget: createNodeBudget(), redactor: createRedactor(options) }).value;

function stored(logs: unknown, context: Record<string, unknown> = {}, redaction = {}) {
    const { body } = encodeWorkflowLogEnvelope(
        {
            designId: '7f1b6c1e-1d3c-4b3a-9c55-7c0ad2a3c111',
            workflowId: 'workflow',
            traceId: 'trace',
            type: 'global',
            origin: 'front',
            logs,
            context,
            errors: [],
        },
        { redaction }
    );
    return JSON.parse(body);
}

describe('workflow log redaction (WW-6128)', () => {
    it('masks sensitive key names at any depth, case-insensitively', () => {
        const value = capture({
            config: {
                args: {
                    email: 'a@b.co',
                    password: 'hunter22',
                    auth: { Token: 'bearer-1', PASSWORD: 'x' },
                    currentPassword: 'old',
                    newPassword: 'new',
                },
            },
            result: {
                user: { id: 'user-1' },
                session: { access_token: 'jwt.a.b', refresh_token: 'refresh', provider_token: 'p', expires_in: 3600 },
            },
            other: {
                apiKey: 'k',
                client_secret: 'cs',
                nonce: 'n',
                signature: 's',
                otp: 123456,
                authToken: 'xano',
                tokenHash: 'h',
            },
        });
        expect(value).toEqual({
            config: {
                args: {
                    email: 'a@b.co',
                    password: REDACTED_VALUE,
                    auth: { Token: REDACTED_VALUE, PASSWORD: REDACTED_VALUE },
                    currentPassword: REDACTED_VALUE,
                    newPassword: REDACTED_VALUE,
                },
            },
            result: {
                user: { id: 'user-1' },
                session: {
                    access_token: REDACTED_VALUE,
                    refresh_token: REDACTED_VALUE,
                    provider_token: REDACTED_VALUE,
                    expires_in: 3600,
                },
            },
            other: {
                apiKey: REDACTED_VALUE,
                client_secret: REDACTED_VALUE,
                nonce: REDACTED_VALUE,
                signature: REDACTED_VALUE,
                otp: REDACTED_VALUE,
                authToken: REDACTED_VALUE,
                tokenHash: REDACTED_VALUE,
            },
        });
    });

    it('keeps null, undefined, empty strings and booleans, so "not set" stays visible', () => {
        expect(capture({ password: null, token: '', secret: false, apiKey: undefined, access_token: 'set' })).toEqual({
            password: null,
            token: '',
            secret: false,
            access_token: REDACTED_VALUE,
        });
    });

    it('masks sensitive headers inside header objects only', () => {
        const value = capture({
            headers: {
                Authorization: 'Bearer abc',
                'X-Api-Key': 'k',
                'X-Session-Id': 's',
                'Content-Type': 'application/json',
                Accept: '*/*',
            },
            webhook_headers: { 'x-signature': 'sig' },
            body: { monkey: 'banana', 'X-Session-Id': 'kept outside headers' },
        });
        expect(value).toEqual({
            headers: {
                Authorization: REDACTED_VALUE,
                'X-Api-Key': REDACTED_VALUE,
                'X-Session-Id': REDACTED_VALUE,
                'Content-Type': 'application/json',
                Accept: '*/*',
            },
            webhook_headers: { 'x-signature': REDACTED_VALUE },
            body: { monkey: 'banana', 'X-Session-Id': 'kept outside headers' },
        });
    });

    it('masks the value of {key, value} pairs whose key is sensitive', () => {
        expect(
            capture({
                headers: [
                    { key: 'Authorization', value: 'Bearer abc' },
                    { key: 'apikey', value: 'service-role' },
                    { key: 'Content-Type', value: 'application/json' },
                ],
                queries: [{ key: 'page', value: '2' }],
            })
        ).toEqual({
            headers: [
                { key: 'Authorization', value: REDACTED_VALUE },
                { key: 'apikey', value: REDACTED_VALUE },
                { key: 'Content-Type', value: 'application/json' },
            ],
            queries: [{ key: 'page', value: '2' }],
        });
    });

    it('keeps ordinary {name, value} data readable: the broad header pattern applies only inside headers', () => {
        const data = {
            chart: [
                { name: 'Author', value: 'Jane Doe' },
                { name: 'Sessions', value: 1234 },
                { key: 'Keyboards', value: 12 },
                { name: 'password', value: 'hunter22' },
                { key: 'Authorization', value: 'Bearer abc' },
            ],
            headers: [{ name: 'X-Session-Id', value: 'sess-1' }],
            webhook_headers: [[{ key: 'X-Signature-Key', value: 'sig-1' }]],
        };
        const expected = {
            chart: [
                { name: 'Author', value: 'Jane Doe' },
                { name: 'Sessions', value: 1234 },
                { key: 'Keyboards', value: 12 },
                // Exact secret key names (rule 1) stay masked everywhere.
                { name: 'password', value: REDACTED_VALUE },
                { key: 'Authorization', value: REDACTED_VALUE },
            ],
            headers: [{ name: 'X-Session-Id', value: REDACTED_VALUE }],
            webhook_headers: [[{ key: 'X-Signature-Key', value: REDACTED_VALUE }]],
        };
        expect(capture(data)).toEqual(expected);
        expect(redactDeep(data)).toEqual(expected);
        // The value of a header pair can hold data: its own keys are not under a header container.
        expect(capture({ headers: [{ key: 'X-Meta', value: { name: 'Author', value: 'Jane' } }] })).toEqual({
            headers: [{ key: 'X-Meta', value: { name: 'Author', value: 'Jane' } }],
        });
    });

    it('masks the signature and session token fields of signed upload forms', () => {
        // S3 presigned POST and GCS signed policy fields: the same names as the URL parameters of rule 4.
        const data = {
            result: {
                url: 'https://bucket.s3.amazonaws.com/',
                fields: {
                    key: 'uploads/a.png',
                    'Content-Type': 'image/png',
                    'X-Amz-Algorithm': 'AWS4-HMAC-SHA256',
                    'X-Amz-Credential': 'AKIA/20261210/eu-west-1/s3/aws4_request',
                    'X-Amz-Date': '20261210T000000Z',
                    'x-amz-security-token': 'FwoGZXIvYXdzEJr',
                    Policy: 'eyJleHBpcmF0aW9uIjoi',
                    'X-Amz-Signature': 'b3f0c1d2e3',
                },
                gcs: { 'X-Goog-Signature': 'a1b2c3' },
                pairs: [{ key: 'X-Amz-Signature', value: 'b3f0c1d2e3' }],
            },
        };
        const expected = {
            result: {
                url: 'https://bucket.s3.amazonaws.com/',
                fields: {
                    key: 'uploads/a.png',
                    'Content-Type': 'image/png',
                    'X-Amz-Algorithm': 'AWS4-HMAC-SHA256',
                    'X-Amz-Credential': 'AKIA/20261210/eu-west-1/s3/aws4_request',
                    'X-Amz-Date': '20261210T000000Z',
                    'x-amz-security-token': REDACTED_VALUE,
                    Policy: 'eyJleHBpcmF0aW9uIjoi',
                    'X-Amz-Signature': REDACTED_VALUE,
                },
                gcs: { 'X-Goog-Signature': REDACTED_VALUE },
                pairs: [{ key: 'X-Amz-Signature', value: REDACTED_VALUE }],
            },
        };
        expect(capture(data)).toEqual(expected);
        expect(redactDeep(data)).toEqual(expected);
        expect(stored({ upload: data }).logs).toEqual({ upload: expected });
    });

    it('masks secret query parameters inside URLs', () => {
        const value = capture({
            signedUrl: 'https://x.supabase.co/storage/v1/object/sign/a.png?token=eyJhbGci.payload.sig',
            upload: 'https://bucket.s3.amazonaws.com/k?X-Amz-Credential=AKIA%2F&X-Amz-Signature=abcdef&X-Amz-Expires=900',
            link: 'Click https://app.io/reset?email=a%40b.co&token=xyz#top',
            maps: 'https://maps.googleapis.com/maps/api/js?key=AIza123&monkey=1',
            plain: 'a=b and token is fine as a word',
        }) as Record<string, string>;
        expect(value.signedUrl).toBe('https://x.supabase.co/storage/v1/object/sign/a.png?token=***');
        expect(value.upload).toBe(
            'https://bucket.s3.amazonaws.com/k?X-Amz-Credential=***&X-Amz-Signature=***&X-Amz-Expires=900'
        );
        expect(value.link).toBe('Click https://app.io/reset?email=a%40b.co&token=***#top');
        expect(value.maps).toBe('https://maps.googleapis.com/maps/api/js?key=***&monkey=1');
        expect(value.plain).toBe('a=b and token is fine as a word');
    });

    it('masks known secret values, whole or inside a string, longest first', () => {
        const secretValues = ['sk_live_123456', 'sk_live_123456789', 'short'];
        expect(
            capture(
                {
                    computedConfig: {
                        args: {
                            headers: { 'X-Custom': 'Bearer sk_live_123456789' },
                            url: 'https://api.io/v1?k=sk_live_123456',
                            note: 'short is masked too',
                        },
                    },
                },
                { secretValues }
            )
        ).toEqual({
            computedConfig: {
                args: { headers: { 'X-Custom': 'Bearer ***' }, url: 'https://api.io/v1?k=***', note: '*** is masked too' },
            },
        });
        expect(capture('sk_live_123456', { secretValues })).toBe(REDACTED_VALUE);
    });

    it('never keeps part of a secret value cut by the string size limit', () => {
        const secret = 'sk_live_ABCDEFGHIJKLMNOPQRSTUVWXYZ01234567';
        // A secret masked near the start shifts the text left: one crossing the cut must not slide into what is kept.
        for (let offset = 960; offset <= 1100; offset += 1) {
            const text = `${secret} ${'x'.repeat(offset - secret.length - 2)} ${secret} tail ${'y'.repeat(2000)}`;
            const result = captureBounded(
                { body: text },
                { maxBytes: 64 * 1024, budget: createNodeBudget(), redactor: createRedactor({ secretValues: [secret] }) }
            );
            const kept = (result.value as { body: string }).body;
            for (let start = 0; start + 6 <= secret.length; start += 1) {
                expect(kept, `offset ${offset}`).not.toContain(secret.slice(start, start + 6));
            }
            expect(kept.endsWith('...[TRUNCATED]')).toBe(true);
            expect(result.reasons.string).toBe(1);
        }
    });

    it('marks a string as cut even when masking made the kept part short', () => {
        const secret = 'secret-value-'.repeat(8);
        const result = captureBounded(
            { body: secret.repeat(20) },
            { maxBytes: 64 * 1024, budget: createNodeBudget(), redactor: createRedactor({ secretValues: [secret] }) }
        );
        const kept = (result.value as { body: string }).body;
        // The secret repeats itself, so its occurrences overlap and are masked as one run.
        expect(kept.startsWith(REDACTED_VALUE)).toBe(true);
        expect(kept).not.toContain('secret-value');
        expect(kept.endsWith('...[TRUNCATED]')).toBe(true);
    });

    it('redactPrefix drops the unmatched start of a secret at the cut', () => {
        const redactor = createRedactor({ secretValues: ['ABCDEFGHIJ'] });
        expect(redactor.redactPrefix('short ABCDEFGHIJ', 100)).toEqual({ text: 'short ***', cut: false });
        // Window = 10 + 10 characters: the second secret is cut after "AB"; the last 9 characters are dropped.
        expect(redactor.redactPrefix('ABCDEFGHIJ--------ABCDEFGHIJ', 10)).toEqual({ text: '***-', cut: true });
    });

    it('redactPrefix keeps nothing of a cut secret when masking leaves less than a secret length', () => {
        const redactor = createRedactor({ secretValues: ['ABCDEFGHIJ'] });
        // Window = 4 + 10 characters, cut after 5: the first secret starts before the cut and is masked whole.
        expect(redactor.redactPrefix('ABCDEFGHIJ,ABCDEFGHIJ,ABCDEFGHIJ', 4)).toEqual({ text: '***', cut: true });
        const value = Array(6).fill('ABCDEFGHIJ').join(',');
        for (let limit = 0; limit < value.length; limit += 1) {
            const { text } = redactor.redactPrefix(value, limit);
            expect(text, `limit ${limit}`).toMatch(/^[*,]*$/);
        }
    });

    it('masks a value equal to a known secret whatever its length, as a string or as a number', () => {
        const secretValues = ['Q', '73', 'abc', '4821', 'p@ss!', 'true'];
        const value = {
            computedConfig: {
                args: { letter: 'Q', pair: '73', pin: '4821', amount: 4821, flag: 'true', note: 'abc then p@ss! in QR 73' },
            },
            result: { count: 12, status: 'ok', active: true },
        };
        // Inside a text, short secrets are masked as whole words only, and common values ("73", "true") never.
        const expected = {
            computedConfig: {
                args: { letter: '***', pair: '***', pin: '***', amount: '***', flag: '***', note: '*** then *** in QR 73' },
            },
            result: { count: 12, status: 'ok', active: true },
        };
        expect(capture(value, { secretValues })).toEqual(expected);
        expect(redactDeep(value, { secretValues })).toEqual(expected);
        expect(stored({ action: value }, { note: 'pin 4821' }, { secretValues })).toMatchObject({
            logs: { action: expected },
            context: { note: 'pin ***' },
        });
        // Only the copy changes.
        expect(value.computedConfig.args.amount).toBe(4821);
        expect(createRedactor({ secretValues }).redactNumber(1482100n)).toBe(1482100n);
        expect(createRedactor({ secretValues: ['', null, 7] as unknown as string[] }).secretValues).toEqual(['7']);
    });

    it('masks a short secret inside a text only as a whole word, and a common value never (QA of WW-7350, F-2)', () => {
        const redactor = createRedactor({ secretValues: ['q', 'true', 'Yes', '200', 'p@ss!', 'kQ9z_'] });
        // The QA's cases: a secure value "q" or "true" no longer masks ordinary text.
        expect(redactor.redactString('quick question')).toBe('quick question');
        expect(redactor.redactString('is_active=true')).toBe('is_active=true');
        expect(redactor.redactString('const qty = q.length')).toBe('const qty = ***.length');
        // Anything but a letter or a digit separates words, `_` included; the start and the end of the text too.
        expect(redactor.redactString('q')).toBe('***');
        expect(redactor.redactString('q-q_q q')).toBe('***-***_*** ***');
        expect(redactor.redactString('/leak-q?x=q&y=q1')).toBe('/leak-***?x=***&y=q1');
        expect(redactor.redactString('Iraq, éq, q2, 日q, 𝐀q')).toBe('Iraq, éq, q2, 日q, 𝐀q');
        // A secret edge that is punctuation stands apart on its own (QA of WW-7350, F-5): "p@ss!x" contains "p@ss!".
        expect(redactor.redactString('pass p@ss! p@ss!x xp@ss!')).toBe('pass *** ***x xp@ss!');
        expect(redactor.redactString('Bearer kQ9z_ and xkQ9z_')).toBe('Bearer *** and xkQ9z_');
        // Common values (true, false, null, yes, no, numbers up to 3 digits) are masked only when a value equals them.
        expect(redactor.redactString('Yes, status 200 is true')).toBe('Yes, status 200 is true');
        expect(redactor.redactString('Yes')).toBe('***');
        expect(redactor.redactNumber(200)).toBe('***');
        expect(redactor.redactNumber(2000)).toBe(2000);
        // From 8 characters on, a secret is masked wherever it appears.
        const long = createRedactor({ secretValues: ['abcdefgh', 'abcdefg'] });
        expect(long.redactString('xabcdefghy xabcdefgy abcdefg')).toBe('x***y xabcdefgy ***');
    });

    it('masks a short secret after an escape or next to its own punctuation edge (QA of WW-7350, F-5)', () => {
        const redactor = createRedactor({ secretValues: ['q', 'Rv47350', '4821', '!Qa9z', 'Zk3m#', 'true'] });
        // An URL encoded character right before the secret separates it.
        expect(redactor.redactString('/leak?x%3Dq')).toBe('/leak?x%3D***');
        expect(redactor.redactString('a%2Fq and a%2fq')).toBe('a%2F*** and a%2f***');
        expect(redactor.redactString('Authorization: Bearer%20Rv47350')).toBe('Authorization: Bearer%20***');
        expect(redactor.redactString('pin%204821')).toBe('pin%20***');
        // A printed JSON escape too (console output of JSON.stringify).
        expect(redactor.redactString(JSON.stringify({ log: 'line\nq', tab: 'a\tq', cr: '\rq' }))).toBe(
            '{"log":"line\\n***","tab":"a\\t***","cr":"\\r***"}'
        );
        expect(redactor.redactString('{"a":"x\\nq\\tRv47350\\u00e9q"}')).toBe('{"a":"x\\n***\\t***\\u00e9***"}');
        // \b and \f are JSON escapes too (QA replay #3 of WW-7350).
        expect(redactor.redactString(JSON.stringify({ bs: 'a\bq', ff: 'a\fRv47350' }))).toBe(
            '{"bs":"a\\b***","ff":"a\\f***"}'
        );
        // A secret starting or ending with punctuation is checked only on its letter or digit side.
        expect(redactor.redactString('admin!Qa9z')).toBe('admin***');
        expect(redactor.redactString('Zk3m#abc')).toBe('***abc');
        expect(redactor.redactString('xZk3m#abc and admin!Qa9zx')).toBe('xZk3m#abc and admin!Qa9zx');
        // The F-2 rule stays: a short secret glued to letters or digits is readable, a common value never masked.
        expect(redactor.redactString('quick question about Iraq, q1')).toBe('quick question about Iraq, q1');
        expect(redactor.redactString('is_active=true, %20true, \\ntrue')).toBe('is_active=true, %20true, \\ntrue');
        // Not an escape: an incomplete one, or the escape's letter or digit glued to the secret on the other side.
        expect(redactor.redactString('x%3q, x%Gq, x\\aq, x%3Dqr')).toBe('x%3q, x%Gq, x\\aq, x%3Dqr');
    });

    it('redactPrefix judges a short secret on the original text, not on the kept prefix', () => {
        const redactor = createRedactor({ secretValues: ['ABCDEFGHIJ', 'q'] });
        // A word "q" is masked at every cut that keeps it, even when the cut falls right after it.
        const word = `${'-'.repeat(20)}q${'-'.repeat(20)}`;
        // "qr" is not the word "q": it stays readable even when the cut falls between "q" and "r".
        const notWord = `${'-'.repeat(20)}q${'r'.repeat(20)}`;
        for (let limit = 0; limit < word.length; limit += 1) {
            expect(redactor.redactPrefix(word, limit).text, `limit ${limit}`).toMatch(/^-*(\*\*\*-*)?$/);
            expect(redactor.redactPrefix(notWord, limit).text, `limit ${limit}`).toMatch(/^-*(qr*)?$/);
        }
    });

    it('masks overlapping secrets as one run, and never matches the mask it wrote', () => {
        const redactor = createRedactor({ secretValues: ['abcdefgh', 'efghijkl', '********'] });
        expect(redactor.redactString('xabcdefghijkly')).toBe('x***y');
        expect(redactor.redactString('abcdefghabcdefgh')).toBe('******');
        expect(redactor.redactString('a********b')).toBe('a***b');
        expect(createRedactor({ secretValues: ['aaaaaaaa'] }).redactString('aaaaaaaaa-aaaaaaaa')).toBe('***-***');
    });

    it('redactPrefix never keeps part of a cut secret when a short secret inside it grows into ***', () => {
        // "C" masked as "***" makes the window longer than the original: the cut is placed in the original text.
        const redactor = createRedactor({ secretValues: ['ABCDEFGHIJ', 'C'] });
        const value = `${'-'.repeat(20)}ABCDEFGHIJ${'-'.repeat(20)}`;
        for (let limit = 0; limit < value.length; limit += 1) {
            const { text } = redactor.redactPrefix(value, limit);
            expect(text, `limit ${limit}`).toMatch(/^[-*]*$/);
        }
    });

    it('masks signed URL parameters even when a short secret overlaps the parameter name', () => {
        // Both rules are found on the original text: masking "ke" first used to turn "?key=" into "?***y=", which the
        // URL rule no longer recognized, so the signed value stayed readable.
        const cases: [string[], string, string][] = [
            [['key'], 'https://x.io/f?key=abc123&x=1', 'https://x.io/f?***=***&x=1'],
            // A short secret inside the name is not a whole word (QA of WW-7350, F-2): the name stays, its value is masked.
            [['ke'], 'https://x.io/f?key=abc123&x=1', 'https://x.io/f?key=***&x=1'],
            [['png?toke'], 'https://x.supabase.co/sign/a.png?token=eyJ.payload.sig', 'https://x.supabase.co/sign/a.***n=***'],
            [['Amz-Signa'], 'https://b.s3.io/k?X-Amz-Signature=abcdef&X-Amz-Expires=900', 'https://b.s3.io/k?X-***ture=***&X-Amz-Expires=900'],
            // A secret overlapping the "=" and the value is masked as one run with it.
            [['token=eyJ'], 'https://x.io/f?token=eyJabc&x=1', 'https://x.io/f?***&x=1'],
            [['f?sig=ab'], 'https://x.io/f?sig=abc', 'https://x.io/***'],
        ];
        for (const [secretValues, url, expected] of cases) {
            const redactor = createRedactor({ secretValues });
            expect(redactor.redactString(url), url).toBe(expected);
            // Live debug results (bounded capture), editor panels (deep copy) and stored rows.
            expect(capture({ result: { signedUrl: url } }, { secretValues }), url).toEqual({ result: { signedUrl: expected } });
            expect(redactDeep({ result: { signedUrl: url } }, { secretValues }), url).toEqual({ result: { signedUrl: expected } });
            expect(stored({ action: { result: { signedUrl: url } } }, { event: { url } }, { secretValues }), url).toMatchObject({
                logs: { action: { result: { signedUrl: expected } } },
                context: { event: { url: expected } },
            });
        }
    });

    it('never keeps part of a signed URL value at any cut, with a short secret in the parameter name', () => {
        const value = `${'-'.repeat(20)}https://x.io/f?key=SIGNEDSECRET123&x=y${'-'.repeat(20)}`;
        const redactor = createRedactor({ secretValues: ['ke'] });
        for (let limit = 0; limit <= value.length + 2; limit += 1) {
            const { text } = redactor.redactPrefix(value, limit);
            expect(text, `limit ${limit}`).not.toMatch(/[A-Z0-9]/);
        }
        for (let maxBytes = 8; maxBytes <= 120; maxBytes += 1) {
            const result = captureBounded(
                { url: value },
                { maxBytes, budget: createNodeBudget(), redactor: createRedactor({ secretValues: ['ke'] }) }
            );
            expect(JSON.stringify(result.value).replaceAll('[TRUNCATED]', ''), `maxBytes ${maxBytes}`).not.toMatch(/[A-Z0-9]/);
        }
    });

    it('never keeps part of a secret repeated in the last string kept near the size budget', () => {
        const secret = 'sk_live_ABCDEFGHIJKLMNOPQRSTUVWXYZ01234567';
        const body = `${secret},${secret},${secret},${secret}`;
        // The first string takes most of the budget, so the room left for the body is small.
        for (let maxBytes = 1100; maxBytes <= 1300; maxBytes += 1) {
            const result = captureBounded(
                { first: 'x'.repeat(1000), body },
                { maxBytes, budget: createNodeBudget(), redactor: createRedactor({ secretValues: [secret] }) }
            );
            const kept = JSON.stringify(result.value);
            for (let start = 0; start + 6 <= secret.length; start += 1) {
                expect(kept, `maxBytes ${maxBytes}`).not.toContain(secret.slice(start, start + 6));
            }
        }
    });

    it('masks `code` only under authentication and verification actions, and bare secret results', () => {
        const actions = getActionRedactions({
            verify: { type: 'twilio/verify-check' },
            verifyOtp: { type: 'supabase/auth-verify-otp' },
            http: { type: 'http-request' },
            getToken: { type: 'auth0/get-token-silently' },
        });
        const value = capture(
            {
                verify: { computedConfig: { args: { code: '123456' } } },
                verifyOtp: { config: { args: { code: '654321' } }, result: { code: 'ok' } },
                http: { result: { code: 'ERR_BAD_REQUEST' } },
                getToken: { result: 'eyJhbGciOiJIUzI1NiJ9.e30.sig', config: {} },
            },
            { actions }
        );
        expect(value).toEqual({
            verify: { computedConfig: { args: { code: REDACTED_VALUE } } },
            verifyOtp: { config: { args: { code: REDACTED_VALUE } }, result: { code: REDACTED_VALUE } },
            http: { result: { code: 'ERR_BAD_REQUEST' } },
            getToken: { result: REDACTED_VALUE, config: {} },
        });
    });

    it('never changes the input', () => {
        const input = { config: { args: { password: 'hunter22' } }, result: { session: { access_token: 'jwt' } } };
        const copy = structuredClone(input);
        capture(input);
        redactDeep(input);
        expect(input).toEqual(copy);
    });

    it('masks what the envelope stores: logs, context and errors', () => {
        const envelope = stored(
            {
                signIn: {
                    config: { args: { email: 'a@b.co', password: 'Typed-Pa55' } },
                    result: {
                        user: { id: 'u1', email: 'a@b.co' },
                        session: { access_token: 'jwt', refresh_token: 'refresh' },
                    },
                    error: null,
                },
                update: { config: { varValue: 'Typed-Pa55' }, result: null },
            },
            { parameters: { password: 'p', remember: true }, event: { value: 'Typed-Pa55' } },
            { secretValues: ['Typed-Pa55'] }
        );
        expect(envelope.logs.signIn.config.args).toEqual({ email: 'a@b.co', password: REDACTED_VALUE });
        expect(envelope.logs.signIn.result).toEqual({
            user: { id: 'u1', email: 'a@b.co' },
            session: { access_token: REDACTED_VALUE, refresh_token: REDACTED_VALUE },
        });
        expect(envelope.logs.update.config.varValue).toBe(REDACTED_VALUE);
        expect(envelope.context.parameters).toEqual({ password: REDACTED_VALUE, remember: true });
        expect(envelope.context.event).toEqual({ value: REDACTED_VALUE });
        expect(JSON.stringify(envelope)).not.toContain('Typed-Pa55');
    });

    it('masks secrets in stored error messages and the error summary', () => {
        const envelope = stored(
            {
                call: {
                    error: { name: 'Error', message: 'GET https://api.io?api_key=abc123 failed with sk_test_secret' },
                },
            },
            {},
            { secretValues: ['sk_test_secret'] }
        );
        expect(envelope.errorSummary).toBe('Error: GET https://api.io?api_key=*** failed with ***');
        expect(JSON.stringify(envelope)).not.toContain('abc123');
    });

    it('redactDeep masks a copy for display, with the action scope', () => {
        expect(redactDeep({ args: { code: '1234', password: 'p' } }, { scope: { code: true } })).toEqual({
            args: { code: REDACTED_VALUE, password: REDACTED_VALUE },
        });
        expect(redactDeep({ args: { code: 'E1' } })).toEqual({ args: { code: 'E1' } });
        const circular: Record<string, unknown> = { token: 't' };
        circular.self = circular;
        const copy = redactDeep(circular) as Record<string, unknown>;
        expect(copy.token).toBe(REDACTED_VALUE);
        expect(copy.self).toBe(copy);
    });
});
