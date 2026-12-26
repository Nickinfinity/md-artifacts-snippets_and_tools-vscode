import type { NoteVariable } from 'md-artifacts-client-lib-ts/core';
import type { ParsedVar } from '../types/parsed-artifact.types.js';

/**
 * The one owner of how a variable of the engine becomes a variable of the screens.
 *
 * Pattern: Adapter (Mapper)
 *
 * @example
 * const variables = new VariableMapper().toParsed(note.blocks[0].variables);
 */
export class VariableMapper {
    /**
     * Name and default text of each variable. A structured value becomes the empty text.
     *
     * @param variables - Variables of a note, a draft or a set.
     * @returns The variables in the same order.
     *
     * @example
     * mapper.toParsed([{ name: 'VK-x', value: '1' }]); // [{ name: 'VK-x', defaultValue: '1' }]
     */
    toParsed(variables: readonly NoteVariable[]): ParsedVar[] {
        // ponytail: structured values dropped here; VSX-268 carries them.
        return variables.map(({ name, value }) => ({ name, defaultValue: typeof value === 'string' ? value : '' }));
    }
}
