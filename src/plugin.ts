import { createResourceOpenCodePlugin } from "./index.js"
import { createProductionRuntime } from "./runtime/production.js"

// OVA supplies shared setup; Resource registers V2 tools natively. Importing the package
// neither opens a workspace database nor fetches the embedding model.
export default createResourceOpenCodePlugin(createProductionRuntime())
