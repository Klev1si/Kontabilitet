declare module 'qz-tray' {
  const qz: {
    websocket:{isActive():boolean;connect():Promise<void>};
    printers:{find():Promise<string[]>};
    configs:{create(name:string,options:Record<string,unknown>):unknown};
    print(config:unknown,data:{type:'pixel';format:'image';flavor:'base64';data:string}[]):Promise<void>;
  };
  export default qz;
}
