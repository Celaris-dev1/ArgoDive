import { mountHome } from './home.ts';
import { start } from './native.ts';
import { mountSelf } from './self.ts';

start();
void (location.hash === '#bar' ? mountSelf(document.body) : mountHome(document.body));
