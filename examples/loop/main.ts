//import {timer } from "@uvm/system";

console.log("Loop example running");
// const currentTimeuS: number = timer.getMicroseconds();

// console.log("Current time (uS):", currentTimeuS);

// const startTime: number = Date.now();
// console.log("Time:", startTime);

let sum: number = 0;
for (let i: number = 0; i < 10000; i++) {
	sum += i;
}
console.log("Sum:", sum);
// console.log("Elapsed time:", Date.now() - startTime);

// async function checkAsync(): Promise<void> {
//     console.log("Checking async...");
//     await new Promise(resolve => setTimeout(resolve, 1000));
//     console.log("Async check complete.");
// }

// await checkAsync();