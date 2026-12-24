// SPDX-License-Identifier: GPL-2.0-or-later
import {IconExtension} from './runtime.js';
import {schemaId, options, samples, themeDiameter} from './options.js';
import {round, clearMask} from './render.js';

export default class RoundIcons extends IconExtension {
    enable() {
        this.startIcons('accent-icons@gnome.mmoe.work', {
            kind: 'shape', settings: this.getSettings(schemaId), options,
            samples, themeDiameter, draw: round, clear: clearMask,
        });
    }
}
