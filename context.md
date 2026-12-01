Hey simple last time i build a simple rag and now i am moving forward to build a advance rag pipline so 

basic rag consiste of two pipline one is indexing and another one is query pipline 

so indexing phase is alrady same as simple rag pipline 

Now moving forward what i learned is that we can improve both side of database like query side we can do a lot of thing 
1. so user query we can to its less abstraction and more abstraction 
so in more abstraction we can do step back prompting and in less abstraction we can do query sub-query 
and form user query we can do query rewriteing 
and one more thing is HyDe docuent -> let AI answers user question 

2. form above step we get much better prompt so we can get a better vector embedings rather than just simple query 

3. now we get top_K documents form that vector db then we can perform reciprocal rancking so that we get top-5 and then we pass that top-5 document and user query to the llm with system prompt we can get best answers 

4. and here we can maintain something that is answer to one llm and ask is that correct and rank it if you are not satisficed than we can again pass this to that loop of embading and all and then again ask now this time we get better and if we satisfied with llm score than we give tha answer to the user and we can maintina max retry of 3 like this 

and last we can do gardraling 


so all of this are not done in syncronus so we can use bullmq 
i have atttache image as well can we start writing code step by step so that i can understnd this complete pipline of advance rag 