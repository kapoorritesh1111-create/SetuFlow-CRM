export function multiMeetGuestHttp(ports:{env:NodeJS.ProcessEnv;gateway:(req:Request,args:object)=>Promise<any>}):(req:Request,eventId:string)=>Promise<Response>;
