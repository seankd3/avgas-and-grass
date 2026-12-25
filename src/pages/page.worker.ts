import { type Port, httpPages, servePages } from './source'

// Named by the thread that starts it: "<base> <world id>".
const [base, world] = self.name.split(' ')
servePages(self as unknown as Port, httpPages(base, world))
