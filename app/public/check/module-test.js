// ES module test: imports a second module. If this runs, module loading works here.
import { value } from './module-dep.js';
window.__moduleResult = value;
