import type { Player, Role, Team } from './types.js';

const ROLES: Role[] = ['bat', 'bat', 'bat', 'bat', 'keep', 'all', 'all', 'bowl', 'bowl', 'bowl', 'bowl'];

function team(code: string, name: string, players: string[]): Team {
  return { code, name, players: players.map((p, i): Player => ({ name: p, role: ROLES[i]! })) };
}

/** Invented teams and players. Names are unique across teams because balls refer to players by name. */
export const TEAMS: Team[] = [
  team('MUM', 'Mumbai Monsoons', ['Aarav Shinde', 'Kabir Rane', 'Neel Sawant', 'Rohan Pednekar', 'Yash Gawde', 'Omkar Jadhav', 'Dev Kulkarni', 'Farhan Shaikh', 'Tejas More', 'Aditya Naik', 'Sahil Bhosle']),
  team('DEL', 'Delhi Dynamos', ['Arjun Malhotra', 'Vivaan Kapoor', 'Ishaan Bedi', 'Karan Dhillon', 'Lakshay Arora', 'Mohit Rawat', 'Pranav Tyagi', 'Zaid Qureshi', 'Nitin Dagar', 'Harsh Solanki', 'Gaurav Tomar']),
  team('CHE', 'Chennai Chargers', ['Surya Raghavan', 'Karthik Subbu', 'Vignesh Iyer', 'Ashwath Kumaran', 'Dinesh Pandian', 'Muthu Selvam', 'Bala Natarajan', 'Imran Basha', 'Prakash Velu', 'Gokul Anand', 'Senthil Arumugam']),
  team('KOL', 'Kolkata Kites', ['Anirban Sen', 'Ritwik Ghosh', 'Sourav Dutta', 'Abhik Mitra', 'Debojit Paul', 'Arko Banerjee', 'Subhro Das', 'Rehan Mondal', 'Tanmoy Saha', 'Pritam Roy', 'Joydeep Bose']),
  team('BLR', 'Bengaluru Blazers', ['Nikhil Gowda', 'Chirag Hegde', 'Rahul Shetty', 'Varun Kamath', 'Adarsh Bhat', 'Manoj Reddappa', 'Kiran Poojary', 'Ayaan Khan', 'Srinidhi Rao', 'Pavan Murthy', 'Tarun Nayak']),
  team('PUN', 'Punjab Panthers', ['Gurnoor Sandhu', 'Jasraj Gill', 'Harman Brar', 'Angad Sidhu', 'Parth Bansal', 'Ranveer Grewal', 'Fateh Randhawa', 'Manveer Bajwa', 'Sukhdev Virk', 'Amrit Chahal', 'Dilpreet Mann']),
];
