// uVM hardware-independent desktop counter preview. No project license selected.
import { createDisplay } from '@uvm/display';
import { render } from '@uvm/ui';
import { App } from '../counter/app';

const display = createDisplay({ driver: 'virtual', width: 320, height: 240 });
render(App, { display });
