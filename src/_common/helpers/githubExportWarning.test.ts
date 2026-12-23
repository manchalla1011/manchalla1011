import { describe, expect, it } from 'vitest';
import { githubExportWarning } from './githubExportWarning';

describe('githubExportWarning', () => {
    it('asks for the Interface repository first', () => {
        expect(githubExportWarning({ hasInterface: false, hasServer: false, needsServer: true })).toBe(
            'Choose an Interface repository and branch in Project settings → GitHub to export to GitHub.'
        );
    });

    it('asks for the Server repository only when the project has a backend', () => {
        expect(githubExportWarning({ hasInterface: true, hasServer: false, needsServer: false })).toBe('');
        expect(githubExportWarning({ hasInterface: true, hasServer: false, needsServer: true, inProjectSettings: true })).toBe(
            'This project has a backend. Choose a Server repository and branch to export to GitHub.'
        );
    });

    it('is empty once the required repositories are set', () => {
        expect(githubExportWarning({ hasInterface: true, hasServer: true, needsServer: true })).toBe('');
    });
});
