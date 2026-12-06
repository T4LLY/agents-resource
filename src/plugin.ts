import { createResourceOpenCodePlugin } from "./index.js"
import { createProductionRuntime } from "./runtime/production.js"

// OVA supplies the V1 server and V2 setup entrypoints. Importing the package
// neither opens a workspace database nor fetches the embedding model.
export default createResourceOpenCodePlugin(createProductionRuntime())
